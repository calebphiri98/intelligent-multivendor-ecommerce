import test from "node:test";
import assert from "node:assert/strict";
import {
  readinessForAdmin,
  popularFallback,
} from "../src/recommendations/discovery.js";
import { rankBuyer } from "../src/recommendations/serving.js";
import { createBuyerAdmin } from "../src/admin/buyers.js";
import { createCategoryRequestService } from "../src/category-requests/service.js";
import { checkCatalogue } from "../src/release/catalogue-check.js";
import { verifyFinalRelease } from "../scripts/verify-final-release.js";

const uuid = (n) => "00000000-0000-4000-a000-" + String(n).padStart(12, "0");
const auth = (role) => ({ user: { id: uuid(1), roles: [role] } });
const admin = auth("admin");
const version = "2026-12-13T21:26:04.598312+00:00";
const db = (row) => ({ query: async () => ({ rows: [row] }) });
const fail = (code) => ({
  query: async () => {
    throw Object.assign(new Error("database detail"), { code });
  },
});
const blocked = { query: () => assert.fail("Unexpected database call") };
const sample = {
  asOf: version,
  buyersWithViews: 20,
  eligibleBuyers: 20,
  sharedProducts: 20,
  distinctPairs: 100,
};
test("only administrators can read the current recommendation counts", async () => {
  for (const actor of [null, auth("buyer"), auth("seller")])
    await assert.rejects(readinessForAdmin(blocked, actor, "test"), {
      status: 403,
    });
  let args;
  const result = await readinessForAdmin(
    {
      query: async (_sql, values) => {
        args = values;
        return {
          rows: [
            { summary: { ...sample, users: ["private"], events: ["private"] } },
          ],
        };
      },
    },
    admin,
    "live",
  );
  assert.deepEqual(args, [admin.user.id, "live", 5]);
  assert.equal(result.ready, true);
  assert.equal(result.mode, "live");
  assert.ok(!JSON.stringify(result).includes("private"));
});
test("readiness needs every threshold and rejects malformed counts", async () => {
  const run = (extra) =>
    readinessForAdmin(db({ summary: { ...sample, ...extra } }), admin, "test");
  for (const extra of [
    { eligibleBuyers: 19 },
    { sharedProducts: 19 },
    { distinctPairs: 99 },
  ])
    assert.equal((await run(extra)).ready, false);
  for (const extra of [
    { buyersWithViews: 19 },
    { asOf: "?" },
    { distinctPairs: -1 },
    { sharedProducts: "20" },
  ])
    await assert.rejects(run(extra), /summary/);
});
const recent = { method: "recent", items: [] };
const stock = Array.from({ length: 14 }, (_, i) => ({
  id: i,
  in_stock: i !== 1,
  secret: true,
}));
const project = (row) => ({ id: row.id });
test("popularity keeps order and excludes unavailable, unknown, repeated and previously seen products", async () => {
  const pool = db({ ids: [55, 1, 0, 2, 2, 3, 5, 4, 6, 7, 8, 9, 10, 11, 12] });
  const result = await popularFallback(
    pool,
    uuid(1),
    "test",
    stock,
    { enabled: true, events: [{ event_type: "view", product_id: 0 }] },
    recent,
    project,
    new Set([3]),
  );
  assert.deepEqual(result, {
    method: "popularity",
    items: [2, 5, 4, 6, 7, 8, 9, 10].map((id) => ({ id })),
  });
});
test("generic popularity ignores disabled personal history and carries no feedback run", async () => {
  const result = await popularFallback(
    db({ ids: [2] }),
    uuid(1),
    "test",
    stock,
    { enabled: false, events: [{ event_type: "view", product_id: 2 }] },
    recent,
    project,
  );
  assert.deepEqual(result, { method: "popularity", items: [{ id: 2 }] });
});
test("missing aggregates preserve recent stock, while access denials propagate", async () => {
  const run = (pool) =>
    popularFallback(pool, uuid(1), "test", stock, null, recent, project);
  for (const pool of [
    db({ ids: [1] }),
    db({ ids: null }),
    db({ ids: [] }),
    db({ ids: Array(101).fill(2) }),
    fail("57014"),
  ])
    assert.equal(await run(pool), recent);
  await assert.rejects(run(fail("42501")), { status: 403 });
});
test("recent category selections outrank older ones in either event order", () => {
  const items = ["a", "b"].map((id) => ({
    id,
    category_id: id,
    in_stock: true,
  }));
  const model = {
    products: items.map((row) => ({ product_id: row.id, vector: [] })),
  };
  const events = ["2026-01-01", "2026-03-05"].map((occurred_at, i) => ({
    occurred_at,
    category_id: items[i].id,
    event_type: "search",
  }));
  for (const history of [events, events.slice().reverse()])
    assert.equal(
      rankBuyer(items, model, { enabled: true, events: history }).items[0].id,
      "b",
    );
});
test("sandbox cleanup is restricted to administrators and exact isolated fixture identifiers", async () => {
  const route = createCategoryRequestService(blocked);
  const slug = "paychangu-test-f0e115ac";
  await assert.rejects(route.hideSandbox(auth("seller"), uuid(2), { slug }), {
    status: 403,
  });
  for (const body of [
    { slug: "furniture" },
    { slug: slug + "a" },
    { slug, active: false },
    { slug, actor: uuid(7) },
  ])
    await assert.rejects(route.hideSandbox(admin, uuid(2), body), {
      status: 400,
    });
  await assert.rejects(route.hideSandbox(admin, "1", { slug }), {
    status: 400,
  });
  await assert.rejects(
    createCategoryRequestService(fail("23514")).hideSandbox(admin, uuid(2), {
      slug,
    }),
    { status: 409 },
  );
});
test("buyer lookup uses a bound email and cannot be used to enumerate other roles", async () => {
  const api = createBuyerAdmin(blocked);
  for (const actor of [null, auth("seller"), auth("buyer")])
    await assert.rejects(
      api.lookup(actor, { email: "buyer@example.invalid" }),
      { status: 403 },
    );
  for (const body of [{}, { email: "%" }, { email: "a@b.test", role: "admin" }])
    await assert.rejects(api.lookup(admin, body), { status: 400 });
  let params;
  const service = createBuyerAdmin({
    query: async (sql, args) => {
      params = args;
      assert.ok(!sql.includes("a@b.test"));
      return { rows: [] };
    },
  });
  assert.deepEqual(await service.lookup(admin, { email: "  A@B.TEST " }), {
    buyer: null,
  });
  assert.deepEqual(params, ["a@b.test", admin.user.id]);
});
test("access changes require a reason, version and a distinct target, with no role overrides", async () => {
  const api = createBuyerAdmin(blocked);
  const valid = { action: "suspend", reason: "Repeated abuse", version };
  await assert.rejects(api.access(auth("buyer"), uuid(2), valid), {
    status: 403,
  });
  await assert.rejects(api.access(admin, uuid(1), valid), { status: 400 });
  for (const extra of [
    { action: "delete" },
    { version: "yesterday" },
    { reason: " " },
    { reason: "x".repeat(501) },
    { role: "seller" },
  ])
    await assert.rejects(api.access(admin, uuid(2), { ...valid, ...extra }), {
      status: 400,
    });
  for (const [code, status] of [
    ["23514", 409],
    ["P0002", 409],
    ["42501", 403],
    ["22023", 400],
  ])
    await assert.rejects(
      createBuyerAdmin(fail(code)).access(admin, uuid(2), valid),
      { status },
    );
});
test("strict release checks stop before contacting the API if a role is missing", async () => {
  await assert.rejects(
    verifyFinalRelease({
      strict: true,
      env: {},
      fetcher: () => assert.fail("network"),
    }),
    /all three/,
  );
});
const categories = [
  { id: 1, slug: "books" },
  { id: 2, slug: "paychangu-test-f0e115ac" },
];
const page = {
  items: Array.from({ length: 20 }, (_, i) => ({
    id: uuid(i),
    category_id: 1,
    image_id: uuid(7),
  })),
  limit: 20,
  offset: 0,
  hasMore: true,
};
const second = {
  items: [
    {
      id: uuid(30),
      category_id: 2,
      name: "Sandbox item f0e115ac",
      business_name: "PayChangu Test f0e115ac",
    },
  ],
  limit: 20,
  offset: 20,
  hasMore: false,
};
test("release checks include catalogue pages after the first twenty products", async () => {
  const report = await checkCatalogue(
    categories,
    page,
    async (offset) => {
      assert.equal(offset, 20);
      return second;
    },
    assert.ok,
  );
  assert.deepEqual(report, {
    products: 21,
    pages: 2,
    withoutPhotos: 1,
    hasTestCategory: true,
    testProducts: 1,
  });
});
test("release checks reject bad offsets, hidden categories and repeated products", async () => {
  for (const change of [
    { offset: 3 },
    { items: [page.items[1]] },
    { items: [{ id: uuid(99), category_id: 30 }] },
  ])
    await assert.rejects(
      checkCatalogue(
        categories,
        page,
        async () => ({ ...second, ...change }),
        assert.ok,
      ),
    );
});
