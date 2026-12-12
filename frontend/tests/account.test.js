import test from "node:test";
import assert from "node:assert/strict";
import {
  receiptPayload,
  reviewPayload,
  supportPayload,
  canCancel,
  pagePath,
} from "../src/account.js";
test("receipt requires paid eligible dispatched delivery", () => {
  assert.deepEqual(
    receiptPayload({
      payment_eligible: true,
      status: "dispatched",
      fulfillment_method: "delivery",
    }),
    { expectedStatus: "dispatched", status: "delivered" },
  );
  assert.equal(
    receiptPayload({
      payment_eligible: false,
      status: "dispatched",
      fulfillment_method: "delivery",
    }),
    null,
  );
});
test("collection confirmation only after ready", () => {
  assert.equal(
    receiptPayload({
      payment_eligible: true,
      status: "ready",
      fulfillment_method: "collection",
    }).status,
    "delivered",
  );
  assert.equal(
    receiptPayload({
      payment_eligible: true,
      status: "ready",
      fulfillment_method: "delivery",
    }),
    null,
  );
});
test("review input bounded and optional text normalised", () => {
  assert.deepEqual(reviewPayload("5", " "), { rating: 5, body: null });
  for (const n of [0, 6, 2.2, "x"]) assert.throws(() => reviewPayload(n, ""));
  assert.throws(() => reviewPayload(5, "x".repeat(4001)));
});
test("support only sends applicable reference", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  assert.deepEqual(supportPayload("delivery", "Issue", "Details", id), {
    category: "delivery",
    subject: "Issue",
    description: "Details",
    sellerOrderId: id,
  });
  assert.equal(
    supportPayload("general", "Issue", "Details", id).sellerOrderId,
    undefined,
  );
  assert.throws(() => supportPayload("seller", "Issue", "Details", "invalid"));
});
test("cancellation not offered for paid or advanced groups", () => {
  assert.equal(
    canCancel({ status: "pending" }, { payments: [{ status: "paid" }] }),
    false,
  );
  assert.equal(canCancel({ status: "processing" }, { payments: [] }), false);
  assert.equal(
    canCancel({ status: "pending" }, { payments: [{ status: "pending" }] }),
    true,
  );
});
test("pagination uses expected query fields", () => {
  assert.equal(
    pagePath("/notifications", 20, { unread: "true" }),
    "/notifications?limit=20&offset=20&unread=true",
  );
});
