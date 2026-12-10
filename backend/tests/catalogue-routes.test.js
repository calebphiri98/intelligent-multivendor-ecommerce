import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("catalogue route access is public, seller-specific or administrator-only", async () => {
  const tokens = {
    seller: "a".repeat(64),
    buyer: "b".repeat(64),
    admin: "c".repeat(64),
  };
  let creates = 0;
  const authService = {
    authenticate: async (t) => ({
      user: {
        id: "actor",
        roles: [Object.keys(tokens).find((k) => tokens[k] === t)],
      },
    }),
  };
  const catalogueService = {
    publicList: async () => ({ items: [] }),
    categories: async () => ({ items: [] }),
    create: async () => {
      creates++;
      return { status: "draft" };
    },
    privateList: async () => ({ items: [] }),
  };
  const app = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    catalogueService,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (path, role, method = "GET") =>
    fetch(base + path, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
  try {
    assert.equal((await call("/products")).status, 200);
    assert.equal((await call("/seller/products")).status, 401);
    assert.equal((await call("/seller/products", "buyer", "POST")).status, 403);
    assert.equal(
      (await call("/seller/products", "seller", "POST")).status,
      201,
    );
    assert.equal((await call("/admin/products", "seller")).status, 403);
    assert.equal((await call("/admin/products", "admin")).status, 200);
    assert.equal(creates, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
