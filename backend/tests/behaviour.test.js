import test from "node:test";
import assert from "node:assert/strict";
import {
  interactionInput,
  createBehaviourService,
  interactionError,
} from "../src/behaviour/service.js";
const eventId = "00000000-0000-4000-8000-000000000001",
  productId = "00000000-0000-4000-8000-000000000002",
  categoryId = "00000000-0000-4000-8000-000000000003",
  runId = "00000000-0000-4000-8000-000000000004";
const view = { event: "view", eventId, productId },
  auth = { user: { id: "buyer", roles: ["buyer"] } };
test("interaction accepts only category searches, views and run-bound feedback", () => {
  assert.equal(interactionInput(view).productId, productId);
  assert.equal(
    interactionInput({ event: "search", eventId, categoryId }).categoryId,
    categoryId,
  );
  for (const event of ["recommendation_impression", "recommendation_click"])
    assert.equal(
      interactionInput({ event, eventId, productId, runId }).runId,
      runId,
    );
});
test("interaction rejects forged identity, mode, time, search text and extra references", () => {
  for (const [k, v] of Object.entries({
    buyerId: "other",
    mode: "live",
    occurredAt: "today",
    searchQuery: "text",
    categoryId,
    runId,
  }))
    assert.throws(() => interactionInput({ ...view, [k]: v }), { status: 400 });
});
test("interaction rejects invalid IDs and client purchase or rating events", () => {
  for (const b of [
    { ...view, eventId: "bad" },
    { ...view, event: "purchase" },
    { ...view, event: "rating" },
    { event: "search", eventId },
    { event: "recommendation_click", eventId, productId },
  ])
    assert.throws(() => interactionInput(b), { status: 400 });
});
test("behaviour service binds authenticated buyer and server mode", async () => {
  let args;
  const svc = createBehaviourService(
    {
      query: async (sql, a) => {
        assert.match(sql, /marketplace\.record_interaction/);
        args = a;
        return { rows: [{ result: { recorded: true } }] };
      },
    },
    "test",
  );
  assert.deepEqual(await svc.record(auth, view), { recorded: true });
  assert.deepEqual(args, [
    "buyer",
    "test",
    "view",
    eventId,
    productId,
    null,
    null,
  ]);
});
test("behaviour service rejects non-buyer roles and invalid environment", async () => {
  const pool = { query: async () => assert.fail("Unexpected query") };
  assert.throws(() => createBehaviourService(pool, "invalid"));
  await assert.rejects(
    createBehaviourService(pool, "test").record(
      { user: { roles: ["seller"] } },
      view,
    ),
    { status: 403 },
  );
});
test("behaviour returns consent and retry results without fabricating events", async () => {
  for (const reason of ["consent_disabled", "duplicate", "rate_limited"]) {
    const result = { recorded: false, reason };
    const svc = createBehaviourService(
      { query: async () => ({ rows: [{ result }] }) },
      "live",
    );
    assert.deepEqual(await svc.record(auth, view), result);
  }
});
test("behaviour maps expected errors without exposing SQL internals", () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["23505", 409],
    ["22023", 400],
  ]) {
    const e = interactionError({ code, message: "internal details" });
    assert.equal(e.status, status);
    assert.notEqual(e.message, "internal details");
  }
});
