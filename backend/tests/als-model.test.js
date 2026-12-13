import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  prepareALS,
  initialModel,
  iterateALS,
  objective,
  saveALS,
  loadALS,
  trainALS,
  collaborativeScores,
  ALS_CONFIG,
} from "../src/recommendations/als-model.js";
import {
  createRecommendationService,
  rankBuyer,
} from "../src/recommendations/serving.js";
import { fitContentModel } from "../src/recommendations/content-model.js";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const products = Array.from({ length: 25 }, (_, i) => ({
  product_id: id(i + 1),
  category_id: id(i < 12 ? 100 : 101),
  category_name: i < 12 ? "Footwear" : "Electronics",
  name: i < 12 ? `Court shoe ${i}` : `USB charger ${i}`,
  description: "Development fixture",
  brand: "Demo",
  in_stock: true,
}));
const events = Array.from({ length: 20 }, (_, u) =>
  Array.from({ length: 5 }, (_, j) => ({
    buyer_id: id(1000 + u),
    product_id: id(((u + j) % 20) + 1),
    event_type: "view",
  })),
).flat();
function snapshot(interactions = events) {
  const data = { catalogue: products, interactions, ratings: [] };
  return {
    schema_version: 1,
    mode: "test",
    counts: {
      catalogue: products.length,
      interactions: interactions.length,
      ratings: 0,
    },
    data,
    data_sha256: createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex"),
  };
}
const data = prepareALS(snapshot());
const fixtureRows = products.map((p) => ({
  ...p,
  id: p.product_id,
  business_name: "Fixture seller",
  min_price: "1.00",
  available_stock: 1,
  image_id: null,
}));
const content = fitContentModel(products);
test("zero and one-buyer history defer; repeated views are not distinct pairs", () => {
  assert.equal(prepareALS(snapshot([])).ready, false);
  assert.equal(prepareALS(snapshot(Array(100).fill(events[0]))).ready, false);
  assert.equal(data.ready, true);
  assert.equal(
    data.signature,
    prepareALS(snapshot([...events, events[0]])).signature,
  );
});
test("snapshot fingerprint is order-independent and changes when a contributing buyer is removed", () => {
  assert.equal(
    data.signature,
    prepareALS(snapshot([...events].reverse())).signature,
  );
  assert.notEqual(
    data.signature,
    prepareALS(snapshot(events.slice(5))).signature,
  );
  assert.throws(() => prepareALS({ ...snapshot(), mode: "live" }));
});
test("implicit ALS exact updates reduce the regularized confidence objective", () => {
  let m = initialModel(data),
    last = objective(m, data);
  for (let i = 0; i < 5; i++) {
    m = iterateALS(m, data);
    const loss = objective(m, data);
    assert.ok(loss <= last + 1e-7);
    last = loss;
  }
  assert.equal(m.completed, 5);
});
test("checkpoint resumes to deterministic identical final model; unchanged data skips training", async () => {
  const dir = await mkdtemp(join(tmpdir(), "market-als-"));
  try {
    let m = iterateALS(initialModel(data), data);
    await saveALS(dir, m);
    assert.deepEqual(await loadALS(dir), m);
    const r = await trainALS(dir, data);
    assert.equal(r.started_at_iteration, 1);
    assert.equal(r.completed, 30);
    const final = await loadALS(dir);
    while (m.completed < ALS_CONFIG.iterations) m = iterateALS(m, data);
    assert.deepEqual(final, m);
    assert.equal((await trainALS(dir, data)).started_at_iteration, 30);
    const scores = collaborativeScores(final, id(1000));
    assert.equal(scores.seen.size, 5);
    assert.equal(scores.scores.size, 15);
    assert.equal(collaborativeScores(final, id(9999)), null);
    assert.equal(collaborativeScores(initialModel(data), id(1000)), null);
    await trainALS(dir, prepareALS(snapshot([])));
    assert.equal(await loadALS(dir), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("corrupt checkpoint fails closed rather than silently restarting", async () => {
  const dir = await mkdtemp(join(tmpdir(), "market-als-"));
  try {
    await saveALS(dir, initialModel(data));
    const path = join(dir, "als-model-test.json");
    const value = JSON.parse(await readFile(path));
    value.model.userFactors[0][0] = 999;
    await writeFile(path, JSON.stringify(value));
    await assert.rejects(loadALS(dir), /integrity/);
    await assert.rejects(trainALS(dir, data), /integrity/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("hybrid ranking filters known history and unavailable products; no consent ignores model", () => {
  const interests = { enabled: true, events: [events[0]] };
  const signal = {
    seen: new Set([id(1), id(2)]),
    scores: new Map([
      [id(3), 0.1],
      [id(4), 0.9],
      [id(5), 0.2],
    ]),
  };
  const rows = fixtureRows.map((p) =>
    p.id === id(4) ? { ...p, in_stock: false } : p,
  );
  const r = rankBuyer(rows, content, interests, 8, signal);
  assert.equal(r.method, "hybrid");
  assert.ok(r.items.every((p) => ![id(1), id(2), id(4)].includes(p.id)));
  assert.equal(
    rankBuyer(rows, content, { enabled: false, events: [events[0]] }, 8, signal)
      .method,
    "recent",
  );
});
test("serving uses ALS only with exact current population signature and enabled consent", async () => {
  let m = initialModel(data);
  while (m.completed < 30) m = iterateALS(m, data);
  let signature = m.signature,
    enabled = true,
    fail = false,
    loads = 0;
  const pool = {
    async query(sql) {
      if (sql.includes("register_test_recommendation"))
        return { rows: [{ run_id: id(999) }] };
      if (sql.includes("recommendation_test_interests"))
        return { rows: [{ result: { enabled, events: events.slice(0, 5) } }] };
      if (sql.includes("recommendation_test_als_signature")) {
        if (fail) throw Error("unavailable");
        return { rows: [{ signature }] };
      }
      return { rows: fixtureRows };
    },
  };
  const service = createRecommendationService(pool, {
    loadCollaborative: async () => {
      loads++;
      return m;
    },
  });
  const auth = { user: { id: id(1000), roles: ["buyer"] } };
  assert.equal((await service.personal(auth)).method, "hybrid");
  signature = "stale";
  assert.equal((await service.personal(auth)).method, "content");
  signature = m.signature;
  fail = true;
  assert.equal((await service.personal(auth)).method, "content");
  enabled = false;
  const before = loads;
  assert.equal((await service.personal(auth)).method, "recent");
  assert.equal(loads, before);
});
