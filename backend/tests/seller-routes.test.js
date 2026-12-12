import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
const seller = "a".repeat(64),
  buyer = "b".repeat(64),
  admin = "c".repeat(64);
test("seller route permissions, status endpoint and public storefront", async () => {
  let changed = 0;
  const authService = {
    authenticate: async (t) => ({
      user: {
        id: "actor",
        roles: [t === seller ? "seller" : t === admin ? "admin" : "buyer"],
      },
    }),
  };
  const sellerService = {
    own: async () => ({ status: "pending" }),
    listPublic: async () => ({ items: [] }),
    transition: async (a, id, b) => {
      assert.deepEqual(a.user.roles, ["admin"]);
      assert.equal(b.action, "approve");
      changed++;
      return { status: "approved" };
    },
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    sellerService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (p, t, method = "GET", body) =>
    fetch(base + p, {
      method,
      headers: {
        ...(t ? { Authorization: `Bearer ${t}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    assert.equal((await call("/sellers")).status, 200);
    assert.equal((await call("/sellers/me")).status, 401);
    assert.equal((await call("/sellers/me", buyer)).status, 403);
    assert.equal((await call("/sellers/me", seller)).status, 200);
    assert.equal(
      (
        await call("/admin/sellers/x/status", seller, "POST", {
          action: "approve",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await call("/admin/sellers/x/status", buyer, "POST", {
          action: "approve",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await call("/admin/sellers/x/status", admin, "POST", {
          action: "approve",
        })
      ).status,
      200,
    );
    assert.equal(changed, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
