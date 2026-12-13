import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fitContentModel } from "../src/recommendations/content-model.js";
import {
  rankBuyer,
  createRecommendationService,
} from "../src/recommendations/serving.js";
import { collaborativeReadiness } from "../src/recommendations/readiness.js";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n, name, cat = 100, stock = true) => ({
  id: id(n),
  category_id: id(cat),
  category_name: cat === 100 ? "Footwear" : "Electronics",
  name,
  brand: cat === 100 ? "Nike" : "Other",
  description: "",
  in_stock: stock,
  available_stock: stock ? 2 : 0,
  min_price: "2000.00",
  business_name: "Fixture seller",
  image_id: null,
});
const rows = [
  product(3, "USB charger", 200),
  product(1, "Air Force trainers"),
  product(2, "Air Force shoes"),
  product(4, "Air Force trainers", 100, false),
];
const asFeature = (r) => ({ ...r, product_id: r.id });
const model = fitContentModel(rows.map(asFeature));
const view = (n, b = 1000) => ({
  event_type: "view",
  product_id: id(n),
  buyer_id: id(b),
});
const snapshot = (catalogue, interactions) => {
  const data = {
    catalogue: catalogue.map(asFeature),
    interactions,
    ratings: [],
  };
  return {
    schema_version: 1,
    mode: "test",
    counts: {
      catalogue: catalogue.length,
      interactions: interactions.length,
      ratings: 0,
    },
    data,
    data_sha256: createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex"),
  };
};
const ids = (result) => result.items.map((x) => x.id);
test("no consent ignores even supplied history and uses current recent stock", () => {
  const r = rankBuyer(rows, model, { enabled: false, events: [view(1)] });
  assert.equal(r.method, "recent");
  assert.deepEqual(ids(r), [id(3), id(1), id(2)]);
});
test("views build a content profile, exclude viewed and unavailable products", () => {
  const r = rankBuyer(rows, model, { enabled: true, events: [view(1)] });
  assert.equal(r.method, "content");
  assert.deepEqual(ids(r), [id(2)]);
  assert.equal(r.items[0].min_price, "2000.00");
});
test("category-only activity ranks matching products without collaborative data", () => {
  const r = rankBuyer(rows, model, {
    enabled: true,
    events: [{ event_type: "search", category_id: id(200) }],
  });
  assert.equal(r.method, "content");
  assert.deepEqual(ids(r), [id(3)]);
});
test("empty and single-product histories do not invent results", () => {
  assert.deepEqual(rankBuyer([], fitContentModel([]), null).items, []);
  assert.deepEqual(
    rankBuyer([rows[1]], fitContentModel([asFeature(rows[1])]), {
      enabled: true,
      events: [view(1)],
    }).items,
    [],
  );
});
test("public similarity returns current cards and reflects stock changes", async () => {
  let current = rows;
  const s = createRecommendationService({
    query: async () => ({ rows: current }),
  });
  assert.deepEqual(ids(await s.related(id(1))), [id(2)]);
  current = rows.map((r) =>
    r.id === id(2) ? { ...r, in_stock: false, available_stock: 0 } : r,
  );
  assert.deepEqual(ids(await s.related(id(1))), []);
  await assert.rejects(s.related(id(9)), { status: 404 });
  await assert.rejects(s.related("bad"), { status: 400 });
});
test("personal requests use only authenticated buyer ID and recheck interests every time", async () => {
  let enabled = true;
  const calls = [];
  const s = createRecommendationService({
    async query(sql, args) {
      calls.push([sql, args]);
      if (sql.includes("register_test_recommendation"))
        return { rows: [{ run_id: id(999) }] };
      return sql.includes("recommendation_test_interests")
        ? { rows: [{ result: { enabled, events: [view(1)] } }] }
        : { rows };
    },
  });
  const auth = { user: { id: id(1000), roles: ["buyer"] } };
  assert.equal((await s.personal(auth)).method, "content");
  enabled = false;
  assert.equal((await s.personal(auth)).method, "recent");
  assert.deepEqual(
    calls
      .filter(([sql]) => sql.includes("recommendation_test_interests"))
      .map(([, args]) => args),
    [[id(1000)], [id(1000)]],
  );
  await assert.rejects(s.personal({ user: { roles: ["seller"] } }), {
    status: 403,
  });
});
test("catalogue cap fails closed rather than silently truncating", async () => {
  const s = createRecommendationService({
    query: async () => ({ rows: Array(2001).fill(rows[0]) }),
  });
  await assert.rejects(s.related(id(1)), { status: 503 });
});
test("readiness excludes repeated views and category events from distinct pairs", () => {
  const r = collaborativeReadiness(
    snapshot(rows, [
      view(1),
      view(1),
      { event_type: "search", buyer_id: id(1000), category_id: id(100) },
    ]),
  );
  assert.equal(r.buyersWithViews, 1);
  assert.equal(r.eligibleBuyers, 0);
  assert.equal(r.ready, false);
});
test("readiness requires shared product history and sufficient buyers", () => {
  const catalogue = Array.from({ length: 20 }, (_, i) =>
    product(i + 1, `Product ${i}`),
  );
  const events = Array.from({ length: 20 }, (_, i) =>
    Array.from({ length: 5 }, (_, j) => view(((i + j) % 20) + 1, 1000 + i)),
  ).flat();
  const r = collaborativeReadiness(snapshot(catalogue, events));
  assert.equal(r.eligibleBuyers, 20);
  assert.equal(r.sharedProducts, 20);
  assert.equal(r.distinctPairs, 100);
  assert.equal(r.ready, true);
});
test("readiness rejects a non-development or corrupted snapshot", () => {
  assert.throws(() =>
    collaborativeReadiness({ ...snapshot(rows, []), mode: "live" }),
  );
  assert.throws(() =>
    collaborativeReadiness({ ...snapshot(rows, []), data_sha256: "invalid" }),
  );
});

test("personalized run saves actual ranking, and null run falls back without tracking", async () => {
  let run = id(999),
    args;
  const service = createRecommendationService(
    {
      async query(sql, a) {
        if (sql.includes("recommendation_test_interests"))
          return { rows: [{ result: { enabled: true, events: [view(1)] } }] };
        if (sql.includes("register_test_recommendation")) {
          args = a;
          return { rows: [{ run_id: run }] };
        }
        return { rows };
      },
    },
    { loadCollaborative: async () => null },
  );
  const auth = { user: { id: id(1000), roles: ["buyer"] } };
  const result = await service.personal(auth);
  assert.equal(result.runId, id(999));
  assert.equal(result.method, "content");
  assert.equal(args[0], id(1000));
  assert.equal(args[1], "content");
  assert.match(args[2], /^[a-f0-9]{64}$/);
  assert.equal(JSON.parse(args[3])[0].product_id, id(2));
  assert.ok(JSON.parse(args[3])[0].score > 0);
  assert.equal(result.rankedScores, undefined);
  run = null;
  const fallback = await service.personal(auth);
  assert.equal(fallback.method, "recent");
  assert.equal(fallback.runId, undefined);
});
test("aggregate metrics require administrator and bind authenticated actor", async () => {
  const calls = [];
  const service = createRecommendationService({
    async query(sql, args) {
      calls.push([sql, args]);
      return { rows: [{ result: { mode: "test", items: [] } }] };
    },
  });
  await assert.rejects(
    service.metrics({ user: { id: id(1), roles: ["buyer"] } }),
    { status: 403 },
  );
  assert.equal(calls.length, 0);
  assert.deepEqual(
    await service.metrics({ user: { id: id(2), roles: ["admin"] } }),
    { mode: "test", items: [] },
  );
  assert.deepEqual(calls[0][1], [id(2)]);
});

test("concurrent catalogue refresh cannot relabel a ranking with another catalogue version", async () => {
  let latest = rows,
    release,
    entered;
  const blocked = new Promise((r) => {
    release = r;
  });
  const arrived = new Promise((r) => {
    entered = r;
  });
  const versions = [];
  let first = true;
  const s = createRecommendationService(
    {
      async query(sql, args) {
        if (sql.includes("register_test_recommendation")) {
          versions.push(args[2]);
          return { rows: [{ run_id: id(999) }] };
        }
        if (sql.includes("recommendation_test_interests")) {
          if (first) {
            first = false;
            entered();
            await blocked;
          }
          return { rows: [{ result: { enabled: true, events: [view(1)] } }] };
        }
        return { rows: latest };
      },
    },
    { loadCollaborative: async () => null },
  );
  const auth = { user: { id: id(1000), roles: ["buyer"] } };
  const pending = s.personal(auth);
  await arrived;
  latest = rows.map((r) => ({
    ...r,
    description: (r.description || "") + " changed",
  }));
  await s.personal(auth);
  release();
  await pending;
  assert.equal(versions.length, 2);
  assert.notEqual(versions[0], versions[1]);
});
