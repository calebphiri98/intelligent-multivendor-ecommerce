import { test } from "node:test";
import assert from "node:assert/strict";
import { createOrderService } from "../src/orders/service.js";
const actor = "00000000-0000-4000-8000-000000000001",
  order = "00000000-0000-4000-8000-000000000002";
test("order management binds actor, order and server-selected operation", async () => {
  const calls = [];
  const svc = createOrderService({
    query: async (sql, args) => {
      calls.push([sql, args]);
      return { rows: [{ result: { outcome: "deleted" } }] };
    },
  });
  assert.deepEqual(await svc.manage({ user: { id: actor } }, order, "delete"), {
    outcome: "deleted",
  });
  assert.deepEqual(calls, [
    [
      "SELECT marketplace.manage_buyer_order($1,$2,$3) AS result",
      [actor, order, "delete"],
    ],
  ]);
  assert.throws(() => svc.manage({ user: { id: actor } }, order, "override"));
  assert.throws(() => svc.manage({ user: { id: actor } }, "not-an-id", "edit"));
});
test("order conflicts and foreign orders map to safe HTTP errors", async () => {
  for (const [code, status] of [
    ["23514", 409],
    ["P0002", 404],
    ["42501", 403],
  ]) {
    const svc = createOrderService({
      query: async () => {
        throw Object.assign(new Error("private database detail"), { code });
      },
    });
    await assert.rejects(
      svc.manage({ user: { id: actor } }, order, "edit"),
      (e) =>
        e.status === status && !e.message.includes("private database detail"),
    );
  }
});
