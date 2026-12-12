import test from "node:test";
import assert from "node:assert/strict";
import {
  request,
  roleHome,
  catalogueQuery,
  imagePath,
  money,
} from "../src/api.js";
test("request uses relative API, JSON and bearer token", async () => {
  const result = await request("/auth/login", {
    method: "POST",
    body: { email: "test@example.invalid" },
    token: "fake",
    fetcher: async (url, o) => {
      assert.equal(url, "/api/v1/auth/login");
      assert.equal(o.headers.Authorization, "Bearer fake");
      assert.equal(o.credentials, "omit");
      assert.equal(o.redirect, "error");
      assert.deepEqual(JSON.parse(o.body), { email: "test@example.invalid" });
      return new Response('{"ok":true}');
    },
  });
  assert.deepEqual(result, { ok: true });
});
test("handles empty logout response", async () =>
  assert.equal(
    await request("/auth/logout", {
      fetcher: async () => new Response(null, { status: 204 }),
    }),
    null,
  ));
test("handles structured server errors", async () =>
  assert.rejects(
    request("/auth/me", {
      fetcher: async () =>
        new Response('{"error":{"message":"Denied","code":"FORBIDDEN"}}', {
          status: 403,
        }),
    }),
    { status: 403, code: "FORBIDDEN", message: "Denied" },
  ));
test("handles network failure without leaking details", async () =>
  assert.rejects(
    request("/products", {
      fetcher: async () => {
        throw new Error("secret");
      },
    }),
    { code: "NETWORK_ERROR" },
  ));
test("rejects non-local API paths", async () => {
  for (const p of ["https://example.com", "//evil", "/../private", "/\\evil"])
    await assert.rejects(request(p), TypeError);
});
test("catalogue uses supported filter names and encodes search", () => {
  const p = new URL(
    "http://localhost" +
      catalogueQuery({
        q: "a & b",
        categoryId: "c",
        offset: 20,
        available: true,
      }),
  );
  assert.equal(p.searchParams.get("q"), "a & b");
  assert.equal(p.searchParams.get("limit"), "20");
  assert.equal(p.searchParams.get("offset"), "20");
  assert.equal(p.searchParams.get("available"), "true");
  assert.equal(p.searchParams.has("buyerId"), false);
});
test("role landing and image URL", () => {
  assert.equal(roleHome(["admin"]), "/admin");
  assert.equal(roleHome(["seller"]), "/seller");
  assert.equal(roleHome(["buyer"]), "/account");
  assert.equal(
    imagePath("product", "image"),
    "/api/v1/products/product/images/image",
  );
  assert.match(money("1000.00"), /^MK /);
});
