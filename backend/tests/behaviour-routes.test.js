import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("interaction route restricts buyer access and returns rate limit without caching", async () => {
  const authService = {
    authenticate: async (t) => ({
      user: { id: "actor", roles: [t[0] === "a" ? "buyer" : "seller"] },
    }),
  };
  const behaviourService = {
    record: async (a, b) => {
      assert.equal(a.user.id, "actor");
      return b.rate
        ? { recorded: false, reason: "rate_limited" }
        : { recorded: true };
    },
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    behaviourService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const call = (t, body = {}) =>
    fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/buyer/interactions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t.repeat(64)}` } : {}),
        },
        body: JSON.stringify(body),
      },
    );
  try {
    assert.equal((await call()).status, 401);
    assert.equal((await call("b")).status, 403);
    const res = await call("a");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { recorded: true });
    const limited = await call("a", { rate: true });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("retry-after"), "60");
  } finally {
    await new Promise((r) => server.close(r));
  }
});
