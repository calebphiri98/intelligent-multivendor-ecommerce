import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("fulfilment routes require role and forward authenticated actor", async () => {
  const roles = { a: "buyer", b: "seller", c: "admin" };
  const authService = {
    authenticate: async (t) => ({
      user: { id: "test-" + roles[t[0]], roles: [roles[t[0]]] },
    }),
  };
  const fulfilmentService = {
    read: async (a, role, id) => ({ actor: a.user.id, role, id }),
    change: async (a, role, id, body) => ({ actor: a.user.id, role, id, body }),
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    fulfilmentService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (role, token, method = "GET", body) =>
    fetch(`${base}/${role}/order-groups/test/fulfilment`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token.repeat(64)}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    assert.equal((await call("seller", null)).status, 401);
    assert.equal((await call("seller", "a")).status, 403);
    assert.equal((await call("admin", "b")).status, 403);
    const r = await call("seller", "b", "POST", { status: "ready" });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual((await r.json()).group, {
      actor: "test-seller",
      role: "seller",
      id: "test",
      body: { status: "ready" },
    });
    assert.equal((await call("buyer", "a")).status, 200);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
