import test from "node:test";
import assert from "node:assert/strict";
import { request } from "../src/api.js";
test("browser session requests use same-origin credentials and custom header", async () => {
  await request("/auth/browser/refresh", {
    method: "POST",
    body: {},
    browserSession: true,
    fetcher: async (url, options) => {
      assert.equal(url, "/api/v1/auth/browser/refresh");
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.headers["X-Marketplace-Session"], "1");
      return new Response("{}");
    },
  });
});
test("cookie transport cannot be used on other APIs", async () => {
  await assert.rejects(
    request("/products", { method: "POST", browserSession: true }),
    TypeError,
  );
});
