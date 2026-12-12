import test from "node:test";
import assert from "node:assert/strict";
import {
  caseInput,
  messageInput,
  statusInput,
  supportPage,
  supportError,
  createSupportService,
} from "../src/support/service.js";
const uuid = "df8da175-84c3-45fb-82b0-615020200bf0";
const general = {
  category: "general",
  subject: " Help ",
  description: " Test ",
};
test("support validates category-specific references and text", () => {
  assert.equal(caseInput(general).subject, "Help");
  assert.equal(
    caseInput({ ...general, category: "delivery", sellerOrderId: uuid })
      .sellerOrderId,
    uuid,
  );
  for (const b of [
    { ...general, category: "payment" },
    { ...general, productId: uuid },
    { ...general, category: "seller", sellerId: "bad" },
    { ...general, category: "toString" },
    { ...general, subject: "" },
    { ...general, description: "x".repeat(4001) },
  ])
    assert.throws(() => caseInput(b));
});
test("support rejects injected actor, mode, priority and case state", () => {
  for (const k of [
    "openedBy",
    "mode",
    "status",
    "priority",
    "assignedTo",
    "resolution",
  ])
    assert.throws(() => caseInput({ ...general, [k]: "x" }));
});
test("support message requires text and rejects author injection", () => {
  assert.equal(messageInput({ body: " hello " }), "hello");
  for (const b of [
    { body: "" },
    { body: "x".repeat(4001) },
    { body: "hello", authorId: uuid },
  ])
    assert.throws(() => messageInput(b));
});
test("support status update requires reason, expected state and valid priority", () => {
  const b = {
    expectedStatus: "open",
    status: "reviewing",
    priority: "high",
    reason: "Investigating",
  };
  assert.equal(statusInput(b).priority, "high");
  for (const x of [
    { ...b, expectedStatus: null },
    { ...b, reason: "" },
    { ...b, priority: "critical" },
    { ...b, assignedTo: uuid },
  ])
    assert.throws(() => statusInput(x));
});
test("support pages bound limits and reject foreign identity filters", () => {
  assert.deepEqual(supportPage({ limit: "50", offset: "5", status: "open" }), {
    limit: 50,
    offset: 5,
    status: "open",
  });
  for (const q of [
    { limit: "51" },
    { offset: "10001" },
    { status: "bad" },
    { userId: uuid },
    { limit: ["1"] },
  ])
    assert.throws(() => supportPage(q));
  assert.throws(() => supportPage({ status: "open" }, false));
});
test("support service binds authenticated actor and server mode for all operations", async () => {
  const calls = [];
  const pool = {
    query: async (sql, args) => {
      calls.push({ sql, args });
      return {
        rows: [
          {
            result:
              (sql.includes("support_read") && sql.includes("NULL,$3")) ||
              sql.includes("messages_read")
                ? [{ id: 1 }, { id: 2 }]
                : { id: uuid },
          },
        ],
      };
    },
  };
  const s = createSupportService(pool, "test"),
    a = { user: { id: "authenticated" } };
  await s.open(a, general);
  const p = await s.list(a, { limit: "1" });
  assert.equal(p.hasMore, true);
  assert.equal(p.items.length, 1);
  await s.detail(a, uuid);
  await s.messages(a, uuid, {});
  await s.reply(a, uuid, { body: "Hi" });
  await s.update(a, uuid, {
    expectedStatus: "open",
    status: "reviewing",
    reason: "Check",
  });
  assert.equal(calls.length, 6);
  for (const c of calls)
    assert.deepEqual(c.args.slice(0, 2), ["authenticated", "test"]);
  assert.equal(calls[1].args[3], 2);
  assert.throws(() => createSupportService(pool, "other"));
});
test("support maps database errors without exposing internals", () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["23514", 409],
    ["22023", 400],
  ]) {
    const e = supportError({ code, message: "private SQL" });
    assert.equal(e.status, status);
    assert.notEqual(e.message, "private SQL");
  }
});
