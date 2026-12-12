import test from "node:test";
import assert from "node:assert/strict";
import {
  quantityInput,
  consentInput,
  shoppingError,
  createShoppingService,
} from "../src/shopping/service.js";
const auth = { user: { id: "buyer-actor" } },
  sku = "11111111-1111-4111-8111-111111111111",
  product = "22222222-2222-4222-8222-222222222222";
test("cart quantity is bounded and rejects injected buyer or price", () => {
  assert.equal(quantityInput({ quantity: 1 }), 1);
  assert.equal(quantityInput({ quantity: 10000 }), 10000);
  for (const x of [
    {},
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.1 },
    { quantity: "2" },
    { quantity: 10001 },
    { quantity: 1, buyerId: "other" },
    { quantity: 1, price: 1 },
  ])
    assert.throws(() => quantityInput(x), { status: 400 });
});
test("personalization consent requires an explicit boolean", () => {
  assert.equal(consentInput({ personalizationEnabled: true }), true);
  assert.equal(consentInput({ personalizationEnabled: false }), false);
  for (const x of [
    {},
    { personalizationEnabled: "false" },
    { personalizationEnabled: null },
    { personalizationEnabled: true, buyerId: "other" },
  ])
    assert.throws(() => consentInput(x), { status: 400 });
});
test("shopping reads bind the authenticated buyer", async () => {
  const seen = [];
  const s = createShoppingService({
    query: async (sql, args) => {
      seen.push([sql, args]);
      return { rows: [{ result: { items: [] } }] };
    },
  });
  await s.cart(auth);
  await s.wishlist(auth);
  await s.privacy(auth);
  assert.deepEqual(
    seen.map((x) => x[1]),
    [
      ["buyer-actor", "cart"],
      ["buyer-actor", "wishlist"],
      ["buyer-actor", "privacy"],
    ],
  );
  assert.ok(seen.every((x) => x[0].includes("shopping_read($1,$2)")));
});
test("cart mutations use absolute quantity and scoped parameter binding", async () => {
  const seen = [];
  const s = createShoppingService({
    query: async (sql, args) => {
      assert.match(sql, /shopping_write\(\$1,\$2,\$3,\$4,\$5\)/);
      seen.push(args);
      return { rows: [{ result: { items: [] } }] };
    },
  });
  await s.setQuantity(auth, sku, { quantity: 3 });
  await s.removeCart(auth, sku);
  assert.deepEqual(seen, [
    ["buyer-actor", "cart_set", sku, 3, null],
    ["buyer-actor", "cart_remove", sku, null, null],
  ]);
  assert.throws(() => s.setQuantity(auth, "bad", { quantity: 1 }), {
    status: 400,
  });
});
test("wishlist and consent mutations are buyer scoped", async () => {
  const seen = [];
  const s = createShoppingService({
    query: async (_, args) => {
      seen.push(args);
      return { rows: [{ result: {} }] };
    },
  });
  await s.addWishlist(auth, product);
  await s.removeWishlist(auth, product);
  await s.setPrivacy(auth, { personalizationEnabled: false });
  assert.deepEqual(seen, [
    ["buyer-actor", "wishlist_add", product, null, null],
    ["buyer-actor", "wishlist_remove", product, null, null],
    ["buyer-actor", "privacy", null, null, false],
  ]);
});
test("database error responses conceal private details", () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["23514", 409],
    ["40P01", 409],
    ["22023", 400],
  ]) {
    const e = shoppingError({ code, message: "private details" });
    assert.equal(e.status, status);
    assert.notEqual(e.message, "private details");
  }
});
