import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("report routes enforce administrator or seller role and do not cache private reports", async () => {
  const roles = { a: "admin", b: "buyer", c: "seller" };
  const authService = {
    authenticate: async (t) => ({
      user: { id: "actor-" + roles[t[0]], roles: [roles[t[0]]] },
    }),
  };
  const reportingService = {
    summary: async (a, role, q) => ({ actor: a.user.id, role, from: q.from }),
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    reportingService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const call = (role, t, method = "GET") =>
    fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/${role}/reports/summary?from=2026-12-01`,
      { method, headers: t ? { Authorization: `Bearer ${t.repeat(64)}` } : {} },
    );
  try {
    assert.equal((await call("admin")).status, 401);
    assert.equal((await call("admin", "c")).status, 403);
    assert.equal((await call("seller", "a")).status, 403);
    assert.equal((await call("seller", "b")).status, 403);
    for (const [role, t] of [
      ["admin", "a"],
      ["seller", "c"],
    ]) {
      const res = await call(role, t);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.deepEqual(await res.json(), {
        actor: "actor-" + role,
        role,
        from: "2026-12-01",
      });
    }
    assert.equal((await call("admin", "a", "POST")).status, 404);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
