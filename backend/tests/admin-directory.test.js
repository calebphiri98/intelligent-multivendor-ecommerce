import test from "node:test";
import assert from "node:assert/strict";
import { createBuyerAdmin } from "../src/admin/buyers.js";
const actor = "00000000-0000-4000-8000-000000000001",
  target = "00000000-0000-4000-8000-000000000002";
const auth = { user: { id: actor, roles: ["admin"] } },
  buyer = { user: { id: target, roles: ["buyer"] } };
test("directory binds actor and defaults, prevents non-admin and invalid limits", async () => {
  const calls = [];
  const s = createBuyerAdmin({
    query: async (sql, args) => {
      calls.push(args);
      return { rows: [{ result: { items: [], hasMore: false } }] };
    },
  });
  await s.directory(auth, {});
  assert.deepEqual(calls[0], [actor, "", "", "", 20, 0]);
  assert.throws(() => s.directory(buyer, {}), { status: 403 });
  assert.throws(() => s.directory(auth, { limit: 101 }), { status: 400 });
});
test("guarded decisions reject self and invalid versions; unresolved orders return conflict", async () => {
  const s = createBuyerAdmin({
    query: async () => {
      throw Object.assign(new Error("private"), { code: "P2501" });
    },
  });
  const b = {
    action: "delete",
    reason: "Test removal",
    version: "2026-12-18T10:00:00Z",
  };
  assert.throws(() => s.decision(auth, actor, b), { status: 400 });
  assert.throws(() => s.decision(auth, target, { ...b, version: "bad" }), {
    status: 400,
  });
  await assert.rejects(s.decision(auth, target, b), {
    status: 409,
    code: "UNRESOLVED_RECORDS",
  });
});
