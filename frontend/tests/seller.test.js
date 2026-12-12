import test from "node:test";
import assert from "node:assert/strict";
import {
  price,
  stock,
  skuPayload,
  stockPayload,
  nextSellerStatus,
  transitionPayload,
  moveImage,
} from "../src/seller.js";
import { request } from "../src/api.js";
const group = {
    status: "ready",
    payment_eligible: true,
    fulfillment_method: "delivery",
  },
  pid = "00000000-0000-4000-8000-000000000001",
  iid = "00000000-0000-4000-8000-000000000002",
  path = `/seller/products/${pid}/images`;
test("seller prices retain exact strings and reject invalid amounts", () => {
  assert.equal(price("1000.20"), "1000.20");
  for (const v of ["0", "-1", "1e3", "2.001", "01"])
    assert.throws(() => price(v));
});
test("seller stock requires bounded integer", () => {
  assert.equal(stock("0"), 0);
  for (const v of ["", "-1", "1.5", "100000001"]) assert.throws(() => stock(v));
});
test("variant payload preserves option pairs and validates sale price", () => {
  const f = {
    skuCode: "RED",
    label: "Red",
    price: "1000.00",
    salePrice: "900.00",
    stock: "3",
    optionName: "Colour",
    optionValue: "Red",
  };
  assert.deepEqual(skuPayload(f), {
    skuCode: "RED",
    label: "Red",
    price: "1000.00",
    salePrice: "900.00",
    stock: 3,
    options: { Colour: "Red" },
  });
  assert.throws(() => skuPayload({ ...f, salePrice: "1000.00" }));
  assert.throws(() => skuPayload({ ...f, optionValue: "" }));
});
test("stock adjustment carries expected stock and reason", () => {
  assert.deepEqual(stockPayload(3, "4", " Count correction "), {
    expectedStock: 3,
    newStock: 4,
    reason: "Count correction",
  });
  assert.throws(() => stockPayload(3, "3", "No change"));
  assert.throws(() => stockPayload(3, "4", ""));
});
test("seller cannot advance unpaid or delivered orders or confirm collection", () => {
  for (const g of [
    { ...group, payment_eligible: false },
    { ...group, status: "dispatched" },
    { ...group, status: "delivered" },
    { ...group, fulfillment_method: "collection" },
  ])
    assert.equal(nextSellerStatus(g), null);
  assert.equal(nextSellerStatus({ ...group, status: "pending" }), "confirmed");
});
test("dispatch sends expected status and requires carrier", () => {
  assert.deepEqual(transitionPayload(group, "Test carrier", "TEST-ONLY"), {
    expectedStatus: "ready",
    status: "dispatched",
    carrier: "Test carrier",
    trackingReference: "TEST-ONLY",
  });
  assert.throws(() => transitionPayload(group));
  assert.deepEqual(
    transitionPayload({ ...group, status: "processing" }, "ignored"),
    { expectedStatus: "processing", status: "ready" },
  );
});
test("image reorder keeps all identifiers and does not mutate input", () => {
  const x = ["a", "b", "c"];
  assert.deepEqual(moveImage(x, 1, -1), ["b", "a", "c"]);
  assert.deepEqual(x, ["a", "b", "c"]);
  assert.throws(() => moveImage(x, 0, -1));
});
test("raw image upload uses binary body and bearer token only on allowed endpoint", async () => {
  const rawImage = new Blob(["bytes"], { type: "image/png" });
  await request(path, {
    method: "POST",
    rawImage,
    token: "fake",
    fetcher: async (u, o) => {
      assert.equal(u, "/api/v1" + path);
      assert.equal(o.body, rawImage);
      assert.equal(o.headers["Content-Type"], "image/png");
      assert.equal(o.headers.Authorization, "Bearer fake");
      return new Response('{"image":{}}', { status: 201 });
    },
  });
  await assert.rejects(
    request("/auth/login", { method: "POST", rawImage }),
    TypeError,
  );
  await assert.rejects(
    request(path, {
      method: "POST",
      rawImage: new Blob(["x"], { type: "text/plain" }),
    }),
    TypeError,
  );
});
test("private image response accepts only WebP and preserves error handling", async () => {
  const p = path + "/" + iid;
  const b = await request(p, {
    responseType: "image",
    token: "fake",
    fetcher: async (u, o) => {
      assert.equal(o.headers.Accept, "image/webp");
      return new Response("bytes", {
        headers: { "Content-Type": "image/webp" },
      });
    },
  });
  assert.equal(b.type, "image/webp");
  await assert.rejects(
    request(p, {
      responseType: "image",
      fetcher: async () => new Response("{}"),
    }),
    { message: "Unexpected image response." },
  );
  await assert.rejects(
    request(p, {
      responseType: "image",
      fetcher: async () =>
        new Response('{"error":{"message":"Denied"}}', { status: 403 }),
    }),
    { status: 403 },
  );
});
