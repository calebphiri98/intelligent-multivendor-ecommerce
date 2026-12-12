import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("notification routes require authenticated marketplace role and forward recipient", async () => {
  const roles = { a: "buyer", b: "seller", c: "admin", d: "other" };
  const authService = {
    authenticate: async (t) => ({
      user: { id: "actor-" + roles[t[0]], roles: [roles[t[0]]] },
    }),
  };
  const notificationService = {
    list: async (a) => ({ actor: a.user.id, items: [], unreadCount: 0 }),
    markRead: async (a, id) => ({ actor: a.user.id, id }),
    markAllRead: async (a) => ({ actor: a.user.id, updated: 0 }),
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    notificationService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/notifications`;
  const call = (path, token, method = "GET") =>
    fetch(base + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token.repeat(64)}` } : {}),
      },
    });
  try {
    assert.equal((await call("")).status, 401);
    assert.equal((await call("", "d")).status, 403);
    for (const t of ["a", "b", "c"]) {
      const r = await call("", t);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal((await r.json()).actor, "actor-" + roles[t]);
    }
    assert.equal(
      (await (await call("/test/read", "a", "POST")).json()).notification.actor,
      "actor-buyer",
    );
    assert.equal(
      (await (await call("/read-all", "b", "POST")).json()).actor,
      "actor-seller",
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});
