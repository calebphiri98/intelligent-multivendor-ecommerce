import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("inventory routes require seller ownership context or admin read access", async () => {
  const tokens = {
    seller: "a".repeat(64),
    buyer: "b".repeat(64),
    admin: "c".repeat(64),
  };
  let writes = 0;
  const authService = {
    authenticate: async (t) => ({
      user: {
        id: "actor",
        roles: [Object.keys(tokens).find((k) => tokens[k] === t)],
      },
    }),
  };
  const inventoryService = {
    list: async (_a, _p, admin) => ({ admin }),
    history: async () => ({ items: [] }),
    adjust: async () => {
      writes++;
      return { stock: 7 };
    },
  };
  const app = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    inventoryService,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`,
    path = "/seller/products/p/skus";
  const call = (p, role, method = "GET") =>
    fetch(base + p, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
  try {
    assert.equal((await call(path)).status, 401);
    assert.equal((await call(path, "buyer")).status, 403);
    assert.equal((await call(path, "seller")).status, 200);
    assert.equal((await call("/admin/products/p/skus", "seller")).status, 403);
    assert.deepEqual(
      await (await call("/admin/products/p/skus", "admin")).json(),
      { admin: true },
    );
    assert.equal((await call(path + "/k/stock", "seller", "POST")).status, 200);
    assert.equal(
      (await call("/admin/products/p/skus/k/stock", "admin", "POST")).status,
      404,
    );
    assert.equal(writes, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
