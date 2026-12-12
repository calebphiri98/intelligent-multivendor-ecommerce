import test from "node:test";
import assert from "node:assert/strict";
import {
  transitionInput,
  createFulfilmentService,
} from "../src/fulfilment/service.js";
const group = "df8da175-84c3-45fb-82b0-615020200bf0",
  auth = { user: { id: "trusted-actor" } };
test("fulfilment accepts explicit expected status and rejects injected identity or mode", () => {
  assert.equal(
    transitionInput("seller", {
      expectedStatus: "pending",
      status: "confirmed",
    }).expected,
    "pending",
  );
  for (const field of ["actorId", "mode", "paymentStatus"])
    assert.throws(
      () =>
        transitionInput("seller", {
          expectedStatus: "pending",
          status: "confirmed",
          [field]: "fake",
        }),
      { status: 400 },
    );
});
test("only buyer or admin can confirm receipt; buyer cannot dispatch", () => {
  assert.throws(
    () =>
      transitionInput("seller", {
        expectedStatus: "dispatched",
        status: "delivered",
      }),
    { status: 403 },
  );
  assert.throws(
    () =>
      transitionInput("buyer", {
        expectedStatus: "ready",
        status: "dispatched",
        carrier: "Carrier",
      }),
    { status: 403 },
  );
  assert.equal(
    transitionInput("buyer", { expectedStatus: "ready", status: "delivered" })
      .status,
    "delivered",
  );
});
test("admin transitions require reason", () => {
  assert.throws(
    () =>
      transitionInput("admin", {
        expectedStatus: "pending",
        status: "confirmed",
      }),
    { status: 400 },
  );
  assert.equal(
    transitionInput("admin", {
      expectedStatus: "pending",
      status: "confirmed",
      reason: "Correction",
    }).reason,
    "Correction",
  );
});
test("dispatch requires carrier and restricts shipment fields", () => {
  assert.throws(
    () =>
      transitionInput("seller", {
        expectedStatus: "ready",
        status: "dispatched",
      }),
    { status: 400 },
  );
  assert.throws(
    () =>
      transitionInput("seller", {
        expectedStatus: "processing",
        status: "ready",
        carrier: "X",
      }),
    { status: 400 },
  );
  assert.deepEqual(
    transitionInput("seller", {
      expectedStatus: "ready",
      status: "dispatched",
      carrier: " Carrier ",
      trackingReference: "123",
    }),
    {
      expected: "ready",
      status: "dispatched",
      reason: null,
      carrier: "Carrier",
      tracking: "123",
    },
  );
});
test("cancelled and unknown states not accepted by fulfilment", () => {
  for (const status of ["cancelled", "pending", "done"])
    assert.throws(
      () =>
        transitionInput("admin", {
          expectedStatus: "confirmed",
          status,
          reason: "Test",
        }),
      { status: 400 },
    );
});
test("fulfilment binds identity, group and server-selected mode", async () => {
  const calls = [];
  const svc = createFulfilmentService(
    {
      query: async (sql, args) => {
        calls.push({ sql, args });
        return { rows: [{ result: { id: group } }] };
      },
    },
    "test",
  );
  await svc.read(auth, "buyer", group);
  await svc.change(auth, "seller", group, {
    expectedStatus: "ready",
    status: "dispatched",
    carrier: "Carrier",
  });
  assert.deepEqual(calls[0].args, ["trusted-actor", "buyer", group, "test"]);
  assert.deepEqual(calls[1].args, [
    "trusted-actor",
    "seller",
    group,
    "test",
    "ready",
    "dispatched",
    null,
    "Carrier",
    null,
  ]);
  assert.match(calls[1].sql, /\$9/);
  assert.throws(() => createFulfilmentService({}, "other"));
});
test("fulfilment database errors map to safe HTTP responses", async () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["23514", 409],
  ]) {
    const svc = createFulfilmentService(
      {
        query: async () => {
          throw Object.assign(new Error("private detail"), { code });
        },
      },
      "live",
    );
    await assert.rejects(
      svc.read(auth, "buyer", group),
      (e) => e.status === status && !e.message.includes("private detail"),
    );
  }
});
