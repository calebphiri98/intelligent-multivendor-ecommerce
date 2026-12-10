import test from "node:test";
import assert from "node:assert/strict";
import {
  productInput,
  sku,
  categoryInput,
  moderation,
  pagination,
  createCatalogueService,
} from "../src/catalogue/service.js";
const uid = "c63eae92-1445-4f0e-8fee-8db8d990b927";
const good = {
  name: "Demo item",
  categoryId: uid,
  skus: [{ skuCode: "T-1", price: "1500.00", stock: 2 }],
};
test("catalogue validates product and SKU values and denies ownership injection", () => {
  const x = productInput(good, true);
  assert.equal(x.skus[0].stock, 2);
  assert.equal(x.skus[0].label, "Default");
  for (const b of [
    { ...good, sellerId: uid },
    { ...good, status: "published" },
    { ...good, skus: [] },
    { ...good, skus: [good.skus[0], good.skus[0]] },
  ])
    assert.throws(() => productInput(b, true), { status: 400 });
});
test("SKU requires exact decimal strings and nonnegative integer stock", () => {
  for (const p of [0, "0", "NaN", "2.555", "1e3", 123])
    assert.throws(() => sku({ skuCode: "x", price: p }), { status: 400 });
  for (const s of [-1, 1.5, "1"])
    assert.throws(() => sku({ skuCode: "x", price: "2", stock: s }), {
      status: 400,
    });
  assert.throws(() => sku({ skuCode: "x", price: "2", salePrice: "3" }), {
    status: 400,
  });
});
test("category parent and immutable slug rules", () => {
  assert.deepEqual(categoryInput({ name: " Shoes ", slug: "shoes" }, true), {
    name: "Shoes",
    slug: "shoes",
    parentId: null,
  });
  assert.throws(() => categoryInput({ parentId: uid }), { status: 400 });
  assert.throws(() => categoryInput({ active: "false" }), { status: 400 });
});
test("moderation reason and actor injection validation", () => {
  assert.equal(moderation({ action: "approve" }).action, "approve");
  for (const b of [
    { action: "reject" },
    { action: "remove" },
    { action: "approve", actorId: uid },
  ])
    assert.throws(() => moderation(b), { status: 400 });
});
test("catalogue filters are bounded and sorting allowlisted", () => {
  assert.equal(pagination({ q: "shoe" }).sort, "relevance");
  for (const q of [
    { sort: "id;DROP TABLE" },
    { limit: "101" },
    { available: "1" },
    { minPrice: "5", maxPrice: "2" },
    { sellerId: "invalid" },
  ])
    assert.throws(() => pagination(q), { status: 400 });
});
test("product write uses authenticated actor and parameter binding", async () => {
  const s = createCatalogueService({
    query: async (sql, args) => {
      assert.match(sql, /manage_product/);
      assert.equal(args[0], uid);
      assert.equal(JSON.parse(args[1]).name, "Demo item");
      assert.equal(args.length, 2);
      return { rows: [{ result: { status: "draft" } }] };
    },
  });
  assert.deepEqual(await s.create({ user: { id: uid } }, good), {
    status: "draft",
  });
});
test("public catalogue uses restricted views and parameterized filters", async () => {
  const s = createCatalogueService({
    query: async (sql, args) => {
      assert.match(sql, /public_catalogue_products/);
      assert.match(sql, /ORDER BY min_price ASC,id/);
      assert.ok(!sql.includes("test';"));
      assert.equal(args[0], "test';");
      return { rows: [{ id: 1 }, { id: 2 }] };
    },
  });
  assert.deepEqual(
    await s.publicList({ q: "test';", sort: "price_asc", limit: "1" }),
    { items: [{ id: 1 }], limit: 1, offset: 0, hasMore: true },
  );
});
test("database permission and constraint errors are mapped safely", async () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["23505", 409],
    ["22023", 400],
  ]) {
    const s = createCatalogueService({
      query: async () => {
        throw Object.assign(new Error("private details"), { code });
      },
    });
    await assert.rejects(
      s.privateGet({ user: { id: uid } }, uid),
      (e) => e.status === status && !e.message.includes("private details"),
    );
  }
});
