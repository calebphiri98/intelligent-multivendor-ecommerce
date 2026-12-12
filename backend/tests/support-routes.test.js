import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("support routes protect cases and messages and reserve status changes for admins", async () => {
  const roles = { a: "buyer", b: "seller", c: "admin", d: "other" };
  const authService = {
    authenticate: async (t) => ({
      user: { id: "actor-" + roles[t[0]], roles: [roles[t[0]]] },
    }),
  };
  const reply = async (a) => ({ actor: a.user.id });
  const supportService = {
    open: reply,
    list: reply,
    detail: reply,
    messages: reply,
    reply,
    update: reply,
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    supportService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/support/cases`;
  const call = (path, t, method = "GET") =>
    fetch(base + path, {
      method,
      headers: {
        ...(t ? { Authorization: `Bearer ${t.repeat(64)}` } : {}),
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
  try {
    assert.equal((await call("")).status, 401);
    assert.equal((await call("", "d")).status, 403);
    for (const t of ["a", "b", "c"]) {
      const r = await call("", t);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal((await r.json()).actor, "actor-" + roles[t]);
      assert.equal((await call("/test/messages", t, "POST")).status, 201);
    }
    assert.equal((await call("", "a", "POST")).status, 201);
    assert.equal((await call("", "b", "POST")).status, 201);
    assert.equal((await call("", "c", "POST")).status, 403);
    assert.equal((await call("/test/status", "a", "POST")).status, 403);
    assert.equal((await call("/test/status", "b", "POST")).status, 403);
    assert.equal(
      (await (await call("/test/status", "c", "POST")).json()).case.actor,
      "actor-admin",
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});
