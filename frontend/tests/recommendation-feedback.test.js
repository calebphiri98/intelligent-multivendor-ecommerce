import test from "node:test";
import assert from "node:assert/strict";
import { recordFeedback } from "../src/recommendation-feedback.js";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fixture = () => ({
  user: { id: id(1), roles: ["buyer"] },
  runId: id(2),
  productId: id(3),
  event: "recommendation_impression",
  sent: new Set(),
  makeId: () => id(4),
});
test("feedback is run-bound, buyer scoped and deduplicated", async () => {
  const calls = [];
  const f = {
    ...fixture(),
    authenticated: async (p, o) => {
      calls.push([p, o]);
      return p.endsWith("privacy")
        ? { personalizationEnabled: true }
        : { recorded: true };
    },
  };
  assert.equal(await recordFeedback(f), true);
  assert.equal(await recordFeedback(f), false);
  assert.deepEqual(calls[1][1], {
    expectedUserId: id(1),
    method: "POST",
    body: {
      event: "recommendation_impression",
      eventId: id(4),
      productId: id(3),
      runId: id(2),
    },
  });
  assert.equal(calls.length, 2);
});
test("no consent, guest or invalid run cannot submit feedback", async () => {
  let calls = 0;
  const f = {
    ...fixture(),
    authenticated: async () => {
      calls++;
      return { personalizationEnabled: false };
    },
  };
  assert.equal(await recordFeedback({ ...f, user: null }), false);
  assert.equal(await recordFeedback({ ...f, runId: "invalid" }), false);
  assert.equal(await recordFeedback(f), false);
  assert.equal(calls, 1);
});
test("network failure does not propagate or retry", async () => {
  const f = {
    ...fixture(),
    authenticated: async () => {
      throw Error("network");
    },
  };
  assert.equal(await recordFeedback(f), false);
  assert.equal(await recordFeedback(f), false);
});
