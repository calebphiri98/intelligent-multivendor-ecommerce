import test from "node:test";
import assert from "node:assert/strict";
import {
  checkoutInput,
  addressInput,
  pageInput,
  orderError,
  createOrderService,
} from "../src/orders/service.js";
const a = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  b = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  c = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const quote = {
  requestKey: a,
  addressId: b,
  fulfillment: "delivery",
  lines: [
    { skuId: c, quantity: 2, unitPrice: "100.00" },
    { skuId: b, quantity: 1, unitPrice: "5.25" },
  ],
};
test("checkout sorts quoted lines and accepts only exact prices", () => {
  assert.equal(checkoutInput(quote).lines[0].skuId, b);
  for (const unitPrice of [100, "100", "0.00", "01.00", "1e2", "-1.00"])
    assert.throws(() =>
      checkoutInput({
        ...quote,
        lines: [{ skuId: c, quantity: 2, unitPrice }],
      }),
    );
});
test("checkout rejects duplicates, injected actor and invalid quantity", () => {
  assert.throws(() => checkoutInput({ ...quote, buyerId: a }));
  assert.throws(() =>
    checkoutInput({ ...quote, lines: [quote.lines[0], quote.lines[0]] }),
  );
  assert.throws(() =>
    checkoutInput({ ...quote, lines: [{ ...quote.lines[0], quantity: 0 }] }),
  );
});
test("address requires contact and location; rejects ownership injection", () => {
  const addr = {
    recipient: "Test Buyer",
    phone: "0990000000",
    district: "Blantyre",
    cityOrArea: "Test",
    addressLine: "Test address",
  };
  assert.equal(addressInput(addr).city_or_area, "Test");
  assert.throws(() => addressInput({ ...addr, buyerId: a }));
  assert.throws(() => addressInput({ ...addr, phone: "" }));
});
test("order pagination is bounded", () => {
  assert.deepEqual(pageInput({}), [20, 0]);
  assert.throws(() => pageInput({ limit: "26" }));
  assert.throws(() => pageInput({ offset: "-1" }));
});
test("checkout forwards authenticated identity and bound input", async () => {
  let params;
  const service = createOrderService({
    query: async (sql, p) => {
      assert.match(sql, /place_checkout\(\$1,\$2,\$3,\$4,\$5::jsonb\)/);
      params = p;
      return { rows: [{ result: { replayed: false } }] };
    },
  });
  assert.equal(
    (await service.checkout({ user: { id: a } }, quote)).replayed,
    false,
  );
  assert.equal(params[0], a);
  assert.equal(JSON.parse(params[4])[0].skuId, b);
});
test("order errors hide database internals", () => {
  assert.equal(orderError({ code: "P0001", message: "secret" }).status, 409);
  assert.doesNotMatch(
    orderError({ code: "P0001", message: "secret" }).message,
    /secret/,
  );
  assert.equal(orderError({ code: "P0002" }).status, 404);
});
