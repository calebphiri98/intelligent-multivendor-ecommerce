import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("checkout and order routes enforce role and identity", async () => {
  const roles = { a: "buyer", b: "seller", c: "admin" };
  const authService = {
    authenticate: async (t) => ({
      user: { id: "test-" + roles[t[0]], roles: [roles[t[0]]] },
    }),
  };
  const orderService = {
    checkout: async (a) => ({
      order: { buyer_id: a.user.id },
      replayed: false,
    }),
    list: async (a, role) => ({ role, actor: a.user.id }),
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    orderService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (path, role, method = "GET") =>
    fetch(base + path, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${role.repeat(64)}` } : {}),
      },
    });
  try {
    assert.equal((await call("/buyer/checkout", null, "POST")).status, 401);
    assert.equal((await call("/buyer/checkout", "b", "POST")).status, 403);
    const r = await call("/buyer/checkout", "a", "POST");
    assert.equal(r.status, 201);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal((await r.json()).order.buyer_id, "test-buyer");
    assert.equal((await call("/seller/orders", "a")).status, 403);
    assert.deepEqual(await (await call("/seller/orders", "b")).json(), {
      role: "seller",
      actor: "test-seller",
    });
    assert.equal((await call("/admin/orders", "b")).status, 403);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
