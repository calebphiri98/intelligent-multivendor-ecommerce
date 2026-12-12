import test from "node:test";
import assert from "node:assert/strict";
import {
  validQuantity,
  checkoutPayload,
  paymentLink,
  pendingKey,
  readPending,
  savePending,
  clearPending,
} from "../src/shopping.js";
const id = "00000000-0000-4000-8000-000000000001",
  address = "00000000-0000-4000-8000-000000000002",
  key = "00000000-0000-4000-8000-000000000003";
const item = {
  sku_id: id,
  quantity: 2,
  stock: 3,
  state: "available",
  unit_price: "1000.00",
};
const cart = { checkoutReady: true, items: [item] };
test("quantity is bounded by stock and backend limit", () => {
  for (const x of [0, -1, 1.5, "", NaN, Infinity, 4])
    assert.equal(validQuantity(x, 3), false);
  assert.equal(validQuantity("3", 3), true);
  assert.equal(validQuantity(10001, 20000), false);
});
test("checkout retains exact decimal string and SKU quote", () => {
  assert.deepEqual(checkoutPayload(cart, address, "collection", key), {
    requestKey: key,
    addressId: address,
    fulfillment: "collection",
    lines: [{ skuId: id, quantity: 2, unitPrice: "1000.00" }],
  });
});
test("checkout rejects stale or invalid cart and references", () => {
  for (const x of [
    { ...cart, checkoutReady: false },
    { ...cart, items: [] },
    { ...cart, items: [{ ...item, state: "unavailable" }] },
    { ...cart, items: [{ ...item, unit_price: 1000 }] },
    { ...cart, items: [{ ...item, unit_price: "0.00" }] },
    { ...cart, items: [{ ...item, quantity: 4 }] },
    { ...cart, items: [item, item] },
  ])
    assert.throws(() => checkoutPayload(x, address, "delivery", key));
  assert.throws(() => checkoutPayload(cart, "bad", "delivery", key));
  assert.throws(() => checkoutPayload(cart, address, "unknown", key));
});
test("only pending HTTPS checkout URL with matching provider environment allowed", () => {
  const p = {
    status: "pending",
    mode: "test",
    checkoutUrl: "https://test-checkout.paychangu.com/123",
  };
  assert.equal(paymentLink(p), p.checkoutUrl);
  assert.equal(paymentLink({ ...p, status: "paid" }), null);
  assert.equal(paymentLink({ ...p, mode: "live" }), null);
  assert.equal(
    paymentLink({
      ...p,
      mode: "live",
      checkoutUrl: "https://checkout.paychangu.com/123",
    }),
    "https://checkout.paychangu.com/123",
  );
  for (const u of [
    "http://test-checkout.paychangu.com/123",
    "https://test-checkout.paychangu.com.evil.invalid",
    "https://u:p@test-checkout.paychangu.com/123",
    "https://test-checkout.paychangu.com:444/123",
    "javascript:alert(1)",
  ])
    assert.equal(paymentLink({ ...p, checkoutUrl: u }), null);
});
test("pending checkout survives retry with same key and remains buyer scoped", () => {
  const m = new Map(),
    storage = {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, v),
      removeItem: (k) => m.delete(k),
    };
  const p = checkoutPayload(cart, address, "delivery", key);
  savePending(storage, id, p);
  assert.deepEqual(readPending(storage, id), p);
  assert.equal(readPending(storage, address), null);
  clearPending(storage, id);
  assert.equal(readPending(storage, id), null);
  assert.throws(() => pendingKey("bad"));
});
test("invalid persisted checkout and unavailable storage fail closed", () => {
  assert.throws(() => readPending({ getItem: () => "{bad" }, id));
  assert.throws(() =>
    savePending(
      {
        setItem() {
          throw new Error("blocked");
        },
      },
      id,
      {},
    ),
  );
});
