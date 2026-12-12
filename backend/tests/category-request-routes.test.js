import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("direct category routes restrict creation and retire request endpoints", async () => {
  const roles = {
    seller: "a".repeat(64),
    buyer: "b".repeat(64),
    admin: "c".repeat(64),
  };
  let opens = 0,
    decisions = 0;
  const authService = {
    authenticate: async (t) => ({
      user: {
        id: "actor",
        roles: [Object.keys(roles).find((k) => roles[k] === t)],
      },
    }),
  };
  const categoryRequestService = {
    supervise: async () => {
      decisions++;
      return { items: [] };
    },
    create: async () => {
      opens++;
      return {};
    },
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    categoryRequestService,
    catalogueService: {},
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
        ...(role ? { Authorization: `Bearer ${roles[role]}` } : {}),
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
  try {
    assert.equal((await call("/seller/categories", null, "POST")).status, 401);
    assert.equal(
      (await call("/seller/categories", "buyer", "POST")).status,
      403,
    );
    assert.equal(
      (await call("/seller/categories", "admin", "POST")).status,
      403,
    );
    assert.equal(
      (await call("/seller/categories", "seller", "POST")).status,
      201,
    );
    assert.equal(
      (await call("/admin/category-supervision", "seller")).status,
      403,
    );
    assert.equal(
      (await call("/admin/category-supervision", "admin")).status,
      200,
    );
    assert.equal(
      (await call("/admin/categories", "admin", "POST")).status,
      403,
    );
    assert.equal(
      (await call("/seller/category-requests", "seller", "POST")).status,
      404,
    );
    assert.equal(
      (await call("/admin/category-requests/x/decision", "admin", "POST"))
        .status,
      404,
    );
    assert.equal(opens, 1);
    assert.equal(decisions, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
