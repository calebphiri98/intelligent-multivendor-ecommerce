import test from "node:test";
import assert from "node:assert/strict";
import {
  reviewInput,
  moderationInput,
  reviewPage,
  reviewError,
  createReviewService,
} from "../src/reviews/service.js";
const uid = "00000000-0000-0000-0000-000000000001",
  item = "00000000-0000-0000-0000-000000000002",
  auth = { user: { id: uid } };
test("review validates integer stars and bounded optional body", () => {
  assert.deepEqual(reviewInput({ rating: 5, body: " Good " }), {
    rating: 5,
    body: "Good",
  });
  assert.deepEqual(reviewInput({ rating: 1 }), { rating: 1, body: null });
  for (const rating of [0, 6, "5", 1.5, null])
    assert.throws(() => reviewInput({ rating }), { status: 400 });
  assert.throws(() => reviewInput({ rating: 3, body: "x".repeat(4001) }), {
    status: 400,
  });
});
test("review cannot inject buyer, product, mode or moderation state", () => {
  for (const field of ["buyerId", "productId", "mode", "status"])
    assert.throws(() => reviewInput({ rating: 5, [field]: "x" }), {
      status: 400,
    });
});
test("moderation requires reason and expected status", () => {
  assert.deepEqual(
    moderationInput({
      expectedStatus: "pending",
      status: "published",
      reason: "Checked",
    }),
    { expected: "pending", status: "published", reason: "Checked" },
  );
  for (const body of [
    { expectedStatus: "pending", status: "published" },
    { expectedStatus: "hidden", status: "hidden", reason: "x" },
    { expectedStatus: "pending", status: "pending", reason: "x" },
  ])
    assert.throws(() => moderationInput(body), { status: 400 });
});
test("review pagination bounded and filter restricted to admins", () => {
  assert.deepEqual(reviewPage({}), { limit: 20, offset: 0, status: null });
  assert.equal(reviewPage({ status: "hidden" }, true).status, "hidden");
  assert.throws(() => reviewPage({ limit: "51" }), { status: 400 });
  assert.throws(() => reviewPage({ status: "hidden" }), { status: 400 });
});
test("writes use authenticated actor and server mode", async () => {
  let args;
  const service = createReviewService(
    {
      query: async (sql, v) => {
        assert.match(sql, /review_write/);
        args = v;
        return { rows: [{ result: { status: "pending" } }] };
      },
    },
    "test",
  );
  assert.equal(
    (await service.write(auth, item, { rating: 4 }, true)).status,
    "pending",
  );
  assert.deepEqual(args, [uid, "test", item, 4, null, true]);
  assert.throws(() => createReviewService({}, "unknown"));
});
test("public listing scopes mode and paginates without exposing private identities", async () => {
  let args;
  const s = createReviewService(
    {
      query: async (sql, v) => {
        args = v;
        return {
          rows: [
            {
              result: {
                items: [{ rating: 5 }, { rating: 4 }],
                reviewCount: 2,
                averageRating: 4.5,
              },
            },
          ],
        };
      },
    },
    "live",
  );
  const r = await s.publicList(item, { limit: "1" });
  assert.deepEqual(args, [null, "public", "live", item, null, 2, 0]);
  assert.equal(r.hasMore, true);
  assert.equal(r.items.length, 1);
  assert.equal(r.reviewCount, 2);
});
test("review errors conceal SQL internals", () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["23505", 409],
    ["23514", 409],
    ["22023", 400],
  ]) {
    const e = reviewError({ code, message: "private" });
    assert.equal(e.status, status);
    assert.notEqual(e.message, "private");
  }
});
