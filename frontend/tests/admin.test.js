import test from "node:test";
import assert from "node:assert/strict";
import {
  sellerActions,
  productActions,
  reviewActions,
  supportActions,
  moderationPayload,
  reviewModeration,
  supportUpdate,
  categoryCreate,
  categoryEdit,
  adminNext,
  adminFulfilment,
  adminCancellationAvailable,
  adminCancellation,
  adminStatusSteps,
  adminStatusExplanation,
} from "../src/admin.js";
test("seller moderation permits only legal state transitions", () => {
  assert.deepEqual(sellerActions("pending"), ["approve", "reject"]);
  assert.deepEqual(sellerActions("rejected"), []);
  assert.throws(() => moderationPayload("seller", "approved", "approve", ""));
  assert.throws(() => moderationPayload("seller", "approved", "suspend", " "));
  assert.deepEqual(moderationPayload("seller", "suspended", "reactivate", ""), {
    action: "reactivate",
  });
});
test("product moderation requires a reason for archive or reject", () => {
  assert.deepEqual(productActions("archived"), []);
  assert.throws(() => moderationPayload("product", "draft", "approve", ""));
  assert.throws(() => moderationPayload("product", "published", "remove", ""));
  assert.deepEqual(
    moderationPayload("product", "pending", "reject", "wrong photo"),
    { action: "reject", reason: "wrong photo" },
  );
});
test("category requests preserve API fields and reject invalid slug", () => {
  assert.deepEqual(categoryCreate(" Footwear ", "footwear", ""), {
    name: "Footwear",
    slug: "footwear",
    parentId: null,
  });
  assert.throws(() => categoryCreate("Footwear", "Foot Wear", ""));
  assert.deepEqual(categoryEdit("Shoes", false), {
    name: "Shoes",
    active: false,
  });
  assert.throws(() => categoryEdit("Shoes", "false"));
});
test("review moderation requires expected state and reason", () => {
  assert.deepEqual(reviewActions("published"), ["hidden"]);
  assert.throws(() => reviewModeration("published", "published", "same"));
  assert.throws(() => reviewModeration("pending", "published", ""));
  assert.deepEqual(reviewModeration("pending", "published", "checked"), {
    expectedStatus: "pending",
    status: "published",
    reason: "checked",
  });
});
test("support transition and priority-only change respect state machine", () => {
  assert.deepEqual(supportActions("closed"), []);
  assert.throws(() =>
    supportUpdate(
      { status: "open", priority: "normal" },
      "resolved",
      "normal",
      "x",
    ),
  );
  assert.throws(() =>
    supportUpdate(
      { status: "open", priority: "normal" },
      "open",
      "normal",
      "x",
    ),
  );
  assert.deepEqual(
    supportUpdate(
      { status: "open", priority: "normal" },
      "open",
      "high",
      "urgent",
    ),
    {
      expectedStatus: "open",
      status: "open",
      priority: "high",
      reason: "urgent",
    },
  );
});
const g = {
  status: "ready",
  fulfillment_method: "delivery",
  payment_eligible: true,
};
test("administrator dispatch requires eligible payment and reason", () => {
  assert.equal(adminNext({ ...g, payment_eligible: false }), null);
  assert.throws(() => adminFulfilment(g, "", "Carrier"));
  assert.throws(() => adminFulfilment(g, "test", ""));
  assert.deepEqual(adminFulfilment(g, "sandbox", "Carrier", "ABC"), {
    expectedStatus: "ready",
    status: "dispatched",
    carrier: "Carrier",
    trackingReference: "ABC",
    reason: "sandbox",
  });
});
test("administrative receipt differs for collection and delivery", () => {
  assert.deepEqual(
    adminFulfilment(
      { ...g, fulfillment_method: "collection" },
      "verified receipt",
    ),
    {
      expectedStatus: "ready",
      status: "delivered",
      reason: "verified receipt",
    },
  );
  assert.deepEqual(
    adminFulfilment({ ...g, status: "dispatched" }, "verified receipt"),
    {
      expectedStatus: "dispatched",
      status: "delivered",
      reason: "verified receipt",
    },
  );
  assert.equal(adminNext({ ...g, status: "delivered" }), null);
});

test("admin status workflow explains payment holds and terminal states", () => {
  assert.match(
    adminStatusExplanation({ status: "pending", payment_eligible: false }),
    /verified payment/,
  );
  assert.match(
    adminStatusExplanation({ status: "delivered", payment_eligible: true }),
    /No further/,
  );
  assert.equal(
    adminNext({
      status: "pending",
      payment_eligible: true,
      fulfillment_method: "delivery",
    }),
    "confirmed",
  );
  assert.deepEqual(adminStatusSteps({ fulfillment_method: "collection" }), [
    "pending",
    "confirmed",
    "processing",
    "ready",
    "delivered",
  ]);
  assert.ok(
    adminStatusSteps({ fulfillment_method: "delivery" }).includes("dispatched"),
  );
});
test("admin cancellation requests limited to early unverified groups; reason required", () => {
  const pending = { status: "pending", payment_eligible: false };
  assert.deepEqual(adminCancellation(pending, "  Buyer request  "), {
    reason: "Buyer request",
  });
  assert.throws(() => adminCancellation(pending, ""));
  for (const group of [
    { status: "pending", payment_eligible: true },
    { status: "processing", payment_eligible: false },
    { status: "cancelled", payment_eligible: false },
    { status: "pending" },
  ]) {
    assert.equal(adminCancellationAvailable(group), false);
    assert.throws(() => adminCancellation(group, "test"));
  }
});

test("administrator selects actual forward status without intermediate steps", async () => {
  const { adminStatusChoices, adminSelectedFulfilment } =
    await import("../src/admin.js");
  const pending = {
    status: "pending",
    payment_eligible: true,
    fulfillment_method: "delivery",
  };
  assert.deepEqual(adminStatusChoices(pending), [
    "confirmed",
    "processing",
    "ready",
    "dispatched",
    "delivered",
  ]);
  assert.deepEqual(
    adminSelectedFulfilment(pending, "processing", "  Preparing order  "),
    {
      expectedStatus: "pending",
      status: "processing",
      reason: "Preparing order",
    },
  );
  assert.deepEqual(
    adminSelectedFulfilment(pending, "delivered", "Receipt confirmed"),
    {
      expectedStatus: "pending",
      status: "delivered",
      reason: "Receipt confirmed",
    },
  );
  assert.throws(() => adminSelectedFulfilment(pending, "dispatched", "Sent"));
  assert.deepEqual(
    adminSelectedFulfilment(pending, "dispatched", "Sent", "Carrier", "REF"),
    {
      expectedStatus: "pending",
      status: "dispatched",
      reason: "Sent",
      carrier: "Carrier",
      trackingReference: "REF",
    },
  );
  assert.throws(() =>
    adminSelectedFulfilment(
      { ...pending, status: "processing" },
      "confirmed",
      "Rewind",
    ),
  );
  assert.throws(() =>
    adminSelectedFulfilment(
      { ...pending, payment_eligible: false },
      "processing",
      "No payment",
    ),
  );
  assert.throws(() =>
    adminSelectedFulfilment(
      { ...pending, status: "cancelled" },
      "delivered",
      "Invalid",
    ),
  );
  assert.throws(() =>
    adminSelectedFulfilment(
      { ...pending, fulfillment_method: "collection" },
      "dispatched",
      "Invalid",
    ),
  );
  assert.throws(() => adminSelectedFulfilment(pending, "delivered", ""));
});
