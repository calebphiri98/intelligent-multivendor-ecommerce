import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("review routes separate public, buyer and admin access", async () => {
  const roles = { a: "buyer", b: "seller", c: "admin" };
  const authService = {
    authenticate: async (t) => ({
      user: { id: "actor-" + roles[t[0]], roles: [roles[t[0]]] },
    }),
  };
  const reviewService = {
    publicList: async () => ({ items: [] }),
    buyerList: async () => ({ items: [] }),
    adminList: async () => ({ items: [] }),
    write: async (a, id, b, edit) => ({ actor: a.user.id, id, edit: !!edit }),
    moderate: async (a) => ({ actor: a.user.id }),
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    reviewService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (path, token, method = "GET", body) =>
    fetch(base + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token.repeat(64)}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    assert.equal((await call("/products/test/reviews")).status, 200);
    assert.equal((await call("/buyer/reviews")).status, 401);
    assert.equal((await call("/buyer/reviews", "b")).status, 403);
    assert.equal((await call("/admin/reviews", "a")).status, 403);
    const r = await call("/buyer/order-items/test/review", "a", "POST", {
      rating: 5,
    });
    assert.equal(r.status, 201);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual((await r.json()).review, {
      actor: "actor-buyer",
      id: "test",
      edit: false,
    });
    assert.equal(
      (
        await call("/admin/reviews/test/status", "c", "POST", {
          status: "published",
        })
      ).status,
      200,
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});
