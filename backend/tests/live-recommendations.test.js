import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, readdir, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readerUrl,
  extractTrainingSnapshot,
  writeSnapshot,
} from "../src/recommendations/training-export.js";
import {
  prepareALS,
  initialModel,
  saveALS,
  loadALS,
  trainALS,
} from "../src/recommendations/als-model.js";
import { createRecommendationService } from "../src/recommendations/serving.js";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const catalogue = Array.from({ length: 25 }, (_, i) => ({
  product_id: id(i + 1),
  category_id: id(100),
  category_name: "Shoes",
  name: `Court shoe ${i}`,
  brand: "Demo",
  description: "Fixture",
  in_stock: true,
}));
const interactions = Array.from({ length: 20 }, (_, u) =>
  Array.from({ length: 5 }, (_, j) => ({
    buyer_id: id(1000 + u),
    product_id: id(((u + j) % 20) + 1),
    event_type: "view",
  })),
).flat();
function snapshot(mode = "live", events = interactions) {
  const data = { catalogue, interactions: events, ratings: [] };
  return {
    schema_version: 1,
    mode,
    counts: {
      catalogue: catalogue.length,
      interactions: events.length,
      ratings: 0,
    },
    data,
    data_sha256: createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex"),
  };
}
const roles = {
  restricted: true,
  no_memberships: true,
  no_create: true,
  no_other_tables: true,
  no_functions: true,
  views_read_only: true,
};
test("reader roles cannot be exchanged between modes", () => {
  const u =
    "postgresql://marketplace_ml_live_reader:fixture@host/db?sslmode=verify-full";
  assert.equal(readerUrl(u, "live"), u);
  assert.throws(() => readerUrl(u));
  assert.throws(() => readerUrl(u.replace("_live_reader", "_reader"), "live"));
  assert.throws(() => readerUrl(u, "invalid"));
});
test("live export selects only live views and requires the restricted live role", async () => {
  const calls = [];
  let role = "marketplace_ml_live_reader";
  const c = {
    async query(sql, args) {
      calls.push([sql, args]);
      if (sql.includes("FROM pg_roles")) return { rows: [{ role, ...roles }] };
      if (sql.includes("transaction_timestamp"))
        return { rows: [{ extracted_at: "2026-01-01" }] };
      return { rows: [] };
    },
  };
  const s = await extractTrainingSnapshot(c, "live");
  assert.equal(s.summary.mode, "live");
  assert.equal(
    calls.filter(([q]) => q.includes("FROM marketplace.ml_live_")).length,
    3,
  );
  assert.ok(calls.every(([q]) => !q.includes("ml_test_")));
  assert.deepEqual(calls.find(([q]) => q.includes("FROM pg_roles"))[1], [
    ["ml_live_catalogue", "ml_live_interactions", "ml_live_ratings"],
  ]);
  role = "marketplace_ml_reader";
  await assert.rejects(extractTrainingSnapshot(c, "live"), /permission/);
  assert.equal(calls.at(-1)[0], "ROLLBACK");
});
test("live snapshots cannot be written as raw training files", async () => {
  await assert.rejects(
    writeSnapshot("unused", { summary: { mode: "live" }, data: {} }),
    /must not be persisted/,
  );
});
test("ALS checkpoints have separate mode keys and filenames and reject copied wrong-mode files", async () => {
  const d = await mkdtemp(join(tmpdir(), "live-als-"));
  try {
    const live = prepareALS(snapshot(), "live"),
      sandbox = prepareALS(snapshot("test"));
    assert.equal(live.ready, true);
    assert.equal(live.signature, sandbox.signature);
    assert.notEqual(live.key, sandbox.key);
    assert.throws(() => prepareALS(snapshot()));
    await assert.rejects(trainALS(d, live), /mode mismatch/);
    await saveALS(d, initialModel(sandbox));
    await saveALS(d, initialModel(live), "live");
    assert.deepEqual((await readdir(d)).sort(), [
      "als-model-live.json",
      "als-model-test.json",
    ]);
    assert.equal((await loadALS(d, "live")).mode, "live");
    await trainALS(
      d,
      prepareALS(snapshot("live", []), "live"),
      () => {},
      "live",
    );
    assert.equal(await loadALS(d, "live"), null);
    assert.equal((await loadALS(d)).mode, "test");
    await copyFile(
      join(d, "als-model-test.json"),
      join(d, "als-model-live.json"),
    );
    await assert.rejects(loadALS(d, "live"), /identity/);
  } finally {
    await rm(d, { recursive: true, force: true });
  }
});
test("live service uses live-only functions and rejects a test checkpoint even when signature matches", async () => {
  let trained = initialModel(prepareALS(snapshot("test")));
  trained.completed = 30;
  const calls = [];
  const rows = catalogue.map((p) => ({
    ...p,
    id: p.product_id,
    business_name: "Fixture",
    min_price: "1.00",
    available_stock: 1,
    image_id: null,
  }));
  const pool = {
    async query(q) {
      calls.push(q);
      if (q.includes("_interests"))
        return {
          rows: [
            { result: { enabled: true, events: interactions.slice(0, 5) } },
          ],
        };
      if (q.includes("_als_signature"))
        return { rows: [{ signature: trained.signature }] };
      if (q.includes("register_")) return { rows: [{ run_id: id(9999) }] };
      if (q.includes("_metrics"))
        return { rows: [{ result: { mode: "live", items: [] } }] };
      return { rows };
    },
  };
  assert.throws(
    () => createRecommendationService(pool, { mode: "live" }),
    /loader/,
  );
  const s = createRecommendationService(pool, {
    mode: "live",
    loadCollaborative: async () => trained,
  });
  assert.equal(
    (await s.personal({ user: { id: id(1000), roles: ["buyer"] } })).method,
    "content",
  );
  assert.equal(
    (await s.metrics({ user: { id: id(1001), roles: ["admin"] } })).mode,
    "live",
  );
  assert.ok(calls.every((q) => !q.includes("_test_")));
  assert.ok(!calls.some((q) => q.includes("_als_signature")));
});
