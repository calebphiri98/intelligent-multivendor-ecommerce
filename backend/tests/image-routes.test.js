import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("image routes enforce role access and binary upload format", async () => {
  const tokens = {
    seller: "a".repeat(64),
    buyer: "b".repeat(64),
    admin: "c".repeat(64),
  };
  const authService = {
    authenticate: async (t) => ({
      user: {
        id: "actor",
        roles: [Object.keys(tokens).find((k) => tokens[k] === t)],
      },
    }),
  };
  let uploaded = 0;
  const imageService = {
    publicRead: async () => Buffer.from("image"),
    list: async () => ({ items: [] }),
    upload: async (_a, _p, b, m) => {
      uploaded++;
      assert.ok(Buffer.isBuffer(b));
      assert.equal(m, "image/png");
      return { id: "image" };
    },
  };
  const app = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    imageService,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (path, role, method = "GET", type = "image/png") =>
    fetch(base + path, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${tokens[role]}` } : {}),
        ...(method === "POST" ? { "Content-Type": type } : {}),
      },
      ...(method === "POST" ? { body: Buffer.from("x") } : {}),
    });
  try {
    const pub = await call("/products/p/images/i");
    assert.equal(pub.status, 200);
    assert.equal(pub.headers.get("content-type"), "image/webp");
    assert.equal(pub.headers.get("cache-control"), "no-store");
    assert.equal((await call("/seller/products/p/images")).status, 401);
    assert.equal(
      (await call("/seller/products/p/images", "buyer", "POST")).status,
      403,
    );
    assert.equal(
      (await call("/seller/products/p/images", "seller", "POST", "image/gif"))
        .status,
      415,
    );
    assert.equal(
      (await call("/seller/products/p/images", "seller", "POST")).status,
      201,
    );
    assert.equal(
      (await call("/admin/products/p/images", "seller")).status,
      403,
    );
    assert.equal((await call("/admin/products/p/images", "admin")).status, 200);
    assert.equal(uploaded, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
