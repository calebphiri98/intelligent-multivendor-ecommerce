import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  evaluateSnapshot,
  rankingMetrics,
  splitSnapshot,
} from "../src/recommendations/evaluation.js";
import {
  prepareALS,
  initialModel,
  iterateALS,
  ALS_CONFIG,
} from "../src/recommendations/als-model.js";
import {
  parseRenderModel,
  wrapRenderModel,
  renderRecommendationOptions,
} from "../src/recommendations/render-model.js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function snapshot(events, products = 24) {
  const catalogue = Array.from({ length: products }, (_, i) => ({
    product_id: id(i + 1),
    category_id: id(100 + (i % 2)),
    category_name: i % 2 ? "Shoes" : "Clothing",
    name: `Product ${i}`,
    brand: "Test",
    description: "Test catalogue",
    in_stock: i !== products - 1,
  }));
  const data = { catalogue, interactions: events, ratings: [] };
  return {
    schema_version: 1,
    mode: "test",
    counts: Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, v.length]),
    ),
    data_sha256: createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex"),
    data,
  };
}
const event = (u, p, t) => ({
  buyer_id: id(1000 + u),
  product_id: id(p),
  event_type: "view",
  occurred_at: new Date(1700000000000 + t * 1000).toISOString(),
});
test("metrics use fixed K denominator and correct discounted rank", () => {
  const m = rankingMetrics(["a", "b", "a"], new Set(["b", "c"]), 5);
  assert.equal(m.precision, 0.2);
  assert.equal(m.recall, 0.5);
  assert.ok(
    Math.abs(m.ndcg - 1 / Math.log2(3) / (1 + 1 / Math.log2(3))) < 1e-10,
  );
});
test("global chronological split excludes equal timestamps from training and previously seen targets", () => {
  const s = splitSnapshot(
    snapshot([
      event(1, 1, 1),
      event(1, 2, 2),
      event(1, 3, 3),
      event(1, 4, 4),
      event(1, 1, 5),
      event(1, 5, 5),
      event(2, 6, 5),
      event(1, 24, 5),
    ]),
  );
  assert.equal(s.trainCount, 4);
  assert.deepEqual([...s.targets.get(id(1001))], [id(5)]);
  assert.deepEqual([...s.targets.get(id(1002))], [id(6)]);
  assert.ok(
    s.training.data.interactions.every(
      (e) => Date.parse(e.occurred_at) < s.cutoff,
    ),
  );
});
test("empty dataset reports insufficient data with no fabricated metrics", () => {
  const r = evaluateSnapshot(snapshot([]));
  assert.equal(r.status, "insufficient_data");
  assert.deepEqual(r.results, []);
});
test("warm and cold cohorts, absent ALS, bounded metrics and no user identifiers in aggregate", () => {
  const r = evaluateSnapshot(
    snapshot([
      event(1, 1, 1),
      event(1, 2, 2),
      event(1, 3, 3),
      event(1, 4, 4),
      event(1, 5, 5),
      event(2, 6, 5),
    ]),
  );
  assert.equal(r.status, "evaluated");
  assert.deepEqual(r.cohorts, { warm: 1, cold: 1, alsEligible: 0 });
  assert.ok(
    r.results.every(
      (x) =>
        ["popularity", "content"].includes(x.method) &&
        x.precision >= 0 &&
        x.precision <= 1,
    ),
  );
  assert.ok(!JSON.stringify(r).includes(id(1001)));
});
function readyEvents() {
  const events = [];
  for (let u = 0; u < 24; u++)
    for (let i = 0; i < 6; i++)
      events.push(event(u, ((u + i) % 23) + 1, 1 + i));
  return events;
}
test("holdout ALS trained only on prefix and all methods compared on common cohort", () => {
  const events = readyEvents();
  for (let u = 0; u < 24; u++) events.push(event(u, ((u + 8) % 23) + 1, 20));
  for (let i = 0; i < 20; i++) events.push(event(0, 1, 7 + i / 2));
  const r = evaluateSnapshot(snapshot(events));
  assert.equal(r.alsStatus, "trained_on_holdout_prefix");
  assert.ok(r.results.some((x) => x.method === "als"));
  assert.ok(r.results.some((x) => x.method === "hybrid"));
});
test("private hosted model enforces identity, integrity, completeness and fallback", async () => {
  const d = prepareALS(snapshot(readyEvents()));
  assert.ok(d.ready);
  let model = initialModel(d);
  const identity = "a".repeat(64);
  assert.throws(() => wrapRenderModel(model, identity));
  while (model.completed < ALS_CONFIG.iterations) model = iterateALS(model, d);
  const body = wrapRenderModel(model, identity);
  assert.equal(parseRenderModel(body, identity).signature, model.signature);
  assert.throws(() => parseRenderModel(body, "b".repeat(64)));
  assert.throws(() =>
    parseRenderModel(
      body.replace('"completed":30', '"completed":29'),
      identity,
    ),
  );
  const dir = await mkdtemp(join(tmpdir(), "omni-model-"));
  try {
    const path = join(dir, "model.json");
    await writeFile(path, body);
    assert.equal(
      await (
        await renderRecommendationOptions(
          {},
          { identity },
          { path, log: () => {} },
        )
      ).loadCollaborative(),
      null,
    );
    assert.equal(
      (
        await (
          await renderRecommendationOptions(
            { MARKETPLACE_RENDER_COLLABORATIVE: "YES" },
            { identity },
            { path, log: () => {} },
          )
        ).loadCollaborative()
      ).signature,
      model.signature,
    );
    assert.equal(
      await (
        await renderRecommendationOptions(
          { MARKETPLACE_RENDER_COLLABORATIVE: "YES" },
          { identity: "b".repeat(64) },
          { path, log: () => {} },
        )
      ).loadCollaborative(),
      null,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
