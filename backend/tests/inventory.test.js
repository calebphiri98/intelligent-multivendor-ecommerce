import test from "node:test";
import assert from "node:assert/strict";
import {
  adjustment,
  skuEdit,
  paging,
  inventoryError,
  createInventoryService,
} from "../src/inventory/service.js";
const pid = "11111111-1111-4111-8111-111111111111",
  kid = "22222222-2222-4222-8222-222222222222",
  auth = { user: { id: "actor" } };
const valid = { expectedStock: 4, newStock: 9, reason: "Delivery received" };
test("stock adjustments require changed integer quantities and reason", () => {
  assert.deepEqual(adjustment(valid), valid);
  for (const x of [
    { newStock: -1 },
    { newStock: 1.5 },
    { expectedStock: "4" },
    { newStock: 4 },
    { reason: " " },
    { actorId: "other" },
    { newStock: 100000001 },
  ])
    assert.throws(() => adjustment({ ...valid, ...x }), { status: 400 });
});
test("SKU edit protects immutable identity and stock", () => {
  assert.deepEqual(
    skuEdit({ price: "1500.00", salePrice: null, active: true }),
    { price: "1500.00", salePrice: null, active: true },
  );
  for (const x of [
    {},
    { skuCode: "X" },
    { options: { size: "M" } },
    { stock: 0 },
    { price: 5 },
    { price: "0" },
    { price: "10", salePrice: "10" },
    { active: "false" },
  ])
    assert.throws(() => skuEdit(x), { status: 400 });
});
test("history pagination bounded", () => {
  assert.deepEqual(paging({ limit: "100", offset: "0" }), {
    limit: 100,
    offset: 0,
  });
  for (const x of [
    { limit: "101" },
    { offset: "-1" },
    { limit: "1.2" },
    { actor: "x" },
  ])
    assert.throws(() => paging(x), { status: 400 });
});
test("inventory writes bind authenticated actor and validated inputs", async () => {
  let args;
  const service = createInventoryService({
    query: async (sql, a) => {
      assert.match(sql, /manage_inventory\(\$1,\$2,\$3,\$4,\$5::jsonb\)/);
      args = a;
      return { rows: [{ result: { id: kid, active: true, stock: 9 } }] };
    },
  });
  assert.equal(
    (await service.adjust(auth, pid, kid, valid)).stock_status,
    "in_stock",
  );
  assert.deepEqual(args, ["actor", pid, kid, "stock", JSON.stringify(valid)]);
  assert.throws(
    () => service.add(auth, pid, { skuCode: "X", price: "1", stock: -1 }),
    { status: 400 },
  );
});
test("stock summary excludes inactive units and flags shortages", async () => {
  const service = createInventoryService({
    query: async () => ({
      rows: [
        {
          result: [
            { active: true, stock: 0 },
            { active: true, stock: 5 },
            { active: true, stock: 6 },
            { active: false, stock: 99 },
          ],
        },
      ],
    }),
  });
  const r = await service.list(auth, pid);
  assert.deepEqual(r.summary, {
    skuCount: 4,
    activeSkuCount: 3,
    lowStockCount: 1,
    outOfStockCount: 1,
    availableStock: 11,
  });
  assert.deepEqual(
    r.items.map((x) => x.stock_status),
    ["out_of_stock", "low_stock", "in_stock", "inactive"],
  );
});
test("history requests are scoped and paginate with an extra row", async () => {
  let args;
  const service = createInventoryService({
    query: async (_, a) => {
      args = a;
      return { rows: [{ result: [{ id: "3" }, { id: "2" }] }] };
    },
  });
  assert.deepEqual(
    await service.history(auth, pid, kid, { limit: "1" }, true),
    { items: [{ id: "3" }], limit: 1, offset: 0, hasMore: true },
  );
  assert.deepEqual(args, ["actor", pid, kid, true, 2, 0]);
});
test("database conflicts and permissions map safely", () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["23514", 409],
    ["23505", 409],
    ["40P01", 409],
    ["22023", 400],
  ])
    assert.equal(
      inventoryError({ code, message: "private detail" }).status,
      status,
    );
});
