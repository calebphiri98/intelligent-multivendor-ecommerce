import test from "node:test";
import assert from "node:assert/strict";
import {
  behaviourTarget,
  interactionPayload,
  recordBehaviour,
} from "../src/behaviour.js";
const user = { id: "11111111-1111-4111-8111-111111111111", roles: ["buyer"] };
const targetId = "22222222-2222-4222-8222-222222222222";
const eventId = "33333333-3333-4333-8333-333333333333";
const base = { user, event: "view", targetId, eventId };
test("only signed-in buyers with valid targets are eligible", () => {
  assert.ok(behaviourTarget(user, "view", targetId));
  for (const actor of [
    null,
    { ...user, roles: ["seller"] },
    { ...user, roles: ["admin"] },
  ])
    assert.equal(behaviourTarget(actor, "view", targetId), null);
  assert.equal(behaviourTarget(user, "search", ""), null);
  assert.equal(behaviourTarget(user, "purchase", targetId), null);
});
test("payload contains only permitted event fields", () => {
  assert.deepEqual(interactionPayload("view", targetId, eventId), {
    event: "view",
    eventId,
    productId: targetId,
  });
  assert.deepEqual(interactionPayload("search", targetId, eventId), {
    event: "search",
    eventId,
    categoryId: targetId,
  });
  assert.equal(
    interactionPayload("search", "secret search phrase", eventId),
    null,
  );
  assert.equal(interactionPayload("view", targetId, "invalid"), null);
});
test("checks consent before sending a buyer-scoped product view", async () => {
  const calls = [];
  const result = await recordBehaviour({
    ...base,
    authenticated: async (path, options) => {
      calls.push([path, options]);
      return path === "/buyer/privacy"
        ? { personalizationEnabled: true }
        : { recorded: true };
    },
  });
  assert.equal(result, "recorded");
  assert.deepEqual(
    calls.map(([p]) => p),
    ["/buyer/privacy", "/buyer/interactions"],
  );
  assert.equal(calls[0][1].expectedUserId, user.id);
  assert.equal(calls[1][1].expectedUserId, user.id);
  assert.equal(calls[1][1].method, "POST");
  assert.deepEqual(
    calls[1][1].body,
    interactionPayload("view", targetId, eventId),
  );
});
test("disabled or missing consent prevents interaction POST", async () => {
  for (const privacy of [
    { personalizationEnabled: false },
    {},
    null,
    { personalizationEnabled: "true" },
  ]) {
    let calls = 0;
    assert.equal(
      await recordBehaviour({
        ...base,
        authenticated: async (path) => {
          calls++;
          assert.equal(path, "/buyer/privacy");
          return privacy;
        },
      }),
      "consent_disabled",
    );
    assert.equal(calls, 1);
  }
});
test("guest and malformed events make no requests", async () => {
  for (const options of [
    { user: null },
    { targetId: "bad" },
    { eventId: "bad" },
  ]) {
    assert.equal(
      await recordBehaviour({
        ...base,
        ...options,
        authenticated: async () => assert.fail("unexpected request"),
      }),
      "skipped",
    );
  }
});
test("aborted consent request cannot trigger a subsequent POST", async () => {
  const c = new AbortController();
  let calls = 0;
  assert.equal(
    await recordBehaviour({
      ...base,
      signal: c.signal,
      authenticated: async () => {
        calls++;
        c.abort();
        return { personalizationEnabled: true };
      },
    }),
    "aborted",
  );
  assert.equal(calls, 1);
});
test("network errors and rate limiting do not retry or propagate", async () => {
  let calls = 0;
  const result = await recordBehaviour({
    ...base,
    authenticated: async (path) => {
      calls++;
      if (path === "/buyer/privacy") return { personalizationEnabled: true };
      throw Object.assign(new Error("rate limited"), { status: 429 });
    },
  });
  assert.equal(result, "unavailable");
  assert.equal(calls, 2);
});
test("server consent refusal or duplicate is not counted as recorded", async () => {
  for (const reason of ["consent_disabled", "duplicate"]) {
    assert.equal(
      await recordBehaviour({
        ...base,
        authenticated: async (path) =>
          path === "/buyer/privacy"
            ? { personalizationEnabled: true }
            : { recorded: false, reason },
      }),
      "not_recorded",
    );
  }
});
