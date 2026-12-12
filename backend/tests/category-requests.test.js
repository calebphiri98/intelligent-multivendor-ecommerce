import test from "node:test";
import assert from "node:assert/strict";
import {
  categoryProposal,
  categoryError,
  createCategoryRequestService,
} from "../src/category-requests/service.js";
const uid = "c63eae92-1445-4f0e-8fee-8db8d990b927";
test("seller category accepts only name and creates top-level categories", () => {
  assert.deepEqual(categoryProposal({ name: " Shoes " }), {
    name: "Shoes",
    parentId: null,
  });
  for (const b of [
    { name: "Shoes", slug: "fake" },
    { name: "Shoes", sellerId: uid },
    { name: "" },
    { name: "Shoes", parentId: "bad" },
    { name: "Shoes", parentId: uid },
    { name: "Shoes", parentId: null },
  ])
    assert.throws(() => categoryProposal(b), { status: 400 });
});
test("seller category binds authenticated actor and input", async () => {
  const s = createCategoryRequestService({
    query: async (sql, args) => {
      assert.match(sql, /seller_create_category/);
      assert.deepEqual(args, [uid, "Shoes", null]);
      return { rows: [{ result: { name: "Shoes" } }] };
    },
  });
  assert.deepEqual(await s.create({ user: { id: uid } }, { name: "Shoes" }), {
    name: "Shoes",
  });
});
test("admin category supervision binds actor", async () => {
  const s = createCategoryRequestService({
    query: async (sql, args) => {
      assert.match(sql, /admin_category_supervision/);
      assert.deepEqual(args, [uid]);
      return { rows: [{ result: [{ id: 1 }] }] };
    },
  });
  assert.deepEqual(await s.supervise({ user: { id: uid } }), {
    items: [{ id: 1 }],
  });
});
test("category errors conceal database details", () => {
  for (const [code, status] of [
    ["23505", 409],
    ["42501", 403],
    ["54000", 429],
    ["23514", 409],
    ["22023", 400],
  ])
    assert.equal(categoryError({ code }).status, status);
});
