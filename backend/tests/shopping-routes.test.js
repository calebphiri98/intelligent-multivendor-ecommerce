import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("shopping routes require buyer role and forward authenticated identity", async () => {
  const tokens = {
    buyer: "a".repeat(64),
    seller: "b".repeat(64),
    admin: "c".repeat(64),
  };
  const authService = {
    authenticate: async (token) => ({
      user: {
        id: "authenticated-buyer",
        roles: [Object.keys(tokens).find((k) => tokens[k] === token)],
      },
    }),
  };
  let calls = 0;
  const service = {
    cart: async (a) => ({ buyer: a.user.id }),
    setQuantity: async (a, id, b) => {
      calls++;
      return { buyer: a.user.id, id, quantity: b.quantity };
    },
    addWishlist: async () => {
      calls++;
      return {};
    },
    privacy: async () => ({ personalizationEnabled: false }),
  };
  const app = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    shoppingService: service,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/buyer`;
  const call = (path, role, method = "GET", body) =>
    fetch(base + path, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    assert.equal((await call("/cart")).status, 401);
    assert.equal((await call("/cart", "seller")).status, 403);
    assert.equal((await call("/privacy", "admin")).status, 403);
    const r = await call("/cart", "buyer");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual(await r.json(), { buyer: "authenticated-buyer" });
    assert.equal(
      (await call("/cart/items/sku", "seller", "PUT", { quantity: 1 })).status,
      403,
    );
    assert.deepEqual(
      await (
        await call("/cart/items/sku", "buyer", "PUT", { quantity: 2 })
      ).json(),
      { buyer: "authenticated-buyer", id: "sku", quantity: 2 },
    );
    assert.equal(
      (
        await call("/wishlist/items/product", "buyer", "PUT", {
          buyerId: "other",
        })
      ).status,
      400,
    );
    assert.equal(calls, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
