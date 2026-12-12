import test from "node:test";
import assert from "node:assert/strict";
import {
  profilePatch,
  pageQuery,
  transitionInput,
  sellerId,
  createSellerService,
} from "../src/sellers/service.js";
const id = "c63eae92-1445-4f0e-8fee-8db8d990b927";
const auth = { user: { id, roles: ["seller"], seller_id: id } };
test("seller profile patch accepts only editable fields", () => {
  assert.deepEqual(
    profilePatch({
      businessName: " Shop ",
      contactEmail: "SHOP@example.invalid",
      locationDetails: null,
    }),
    {
      business_name: "Shop",
      contact_email: "shop@example.invalid",
      location_details: null,
    },
  );
  for (const body of [
    { status: "approved" },
    { userId: id },
    { slug: "new" },
    {},
    { district: null },
    { description: "x".repeat(2001) },
  ])
    assert.throws(() => profilePatch(body), { status: 400 });
});
test("seller pagination is bounded and admin status filter validated", () => {
  assert.deepEqual(
    pageQuery({ limit: "10", offset: "3", status: "pending" }, true),
    { limit: 10, offset: 3, q: "", status: "pending" },
  );
  for (const q of [
    { limit: "0" },
    { limit: "101" },
    { offset: "-1" },
    { status: "approved" },
    { limit: ["1", "2"] },
  ])
    assert.throws(() => pageQuery(q), { status: 400 });
});
test("seller status transition input requires reason and forbids extra fields", () => {
  assert.deepEqual(transitionInput({ action: "approve" }), {
    action: "approve",
    reason: null,
  });
  for (const b of [
    { action: "reject" },
    { action: "suspend", reason: " " },
    { action: "resubmit" },
    { action: "approve", actorId: id },
  ])
    assert.throws(() => transitionInput(b), { status: 400 });
  assert.throws(() => sellerId("invalid"), { status: 400 });
});
test("seller profile write uses authenticated actor and bound parameters", async () => {
  const svc = createSellerService({
    query: async (sql, params) => {
      assert.match(sql, /update_own_seller/);
      assert.deepEqual(params, [id, '{"business_name":"New name"}']);
      return { rows: [{ result: { status: "pending" } }] };
    },
  });
  assert.deepEqual(await svc.update(auth, { businessName: "New name" }), {
    status: "pending",
  });
});
test("database status conflicts and forbidden errors mapped to safe responses", async () => {
  for (const [code, status] of [
    ["23514", 409],
    ["42501", 403],
    ["P0002", 404],
    ["22023", 400],
  ]) {
    const svc = createSellerService({
      query: async () => {
        throw Object.assign(new Error("private detail"), { code });
      },
    });
    await assert.rejects(
      svc.transition(auth, id, { action: "approve" }),
      (e) => e.status === status && !e.message.includes("private detail"),
    );
  }
});
test("public seller pagination only returns approved active business fields", async () => {
  const svc = createSellerService({
    query: async (sql, params) => {
      assert.match(sql, /s.status='approved' AND u.status='active'/);
      assert.doesNotMatch(
        sql,
        /contact_email|contact_phone|review_note|password_hash/,
      );
      assert.deepEqual(params, ["", 2, 0]);
      return { rows: [{ id: 1 }, { id: 2 }] };
    },
  });
  assert.deepEqual(await svc.listPublic({ limit: "1" }), {
    items: [{ id: 1 }],
    limit: 1,
    offset: 0,
    hasMore: true,
  });
});
