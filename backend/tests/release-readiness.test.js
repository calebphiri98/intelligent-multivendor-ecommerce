import { test } from "node:test";
import assert from "node:assert/strict";
import {
  verifyReleaseMigrations,
  REQUIRED_MIGRATION,
} from "../src/db/release-readiness.js";
import { verifyReleaseAPI } from "../scripts/verify-release-api.js";
const versions = Array.from({ length: 27 }, (_, i) => ({ version: i + 1 }));
test("release readiness requires every migration through administrator status selection 027", async () => {
  assert.equal(REQUIRED_MIGRATION, 27);
  assert.deepEqual(
    await verifyReleaseMigrations({
      query: async (sql, args) => {
        assert.deepEqual(args, [27]);
        return { rows: versions };
      },
    }),
    { migration: 27 },
  );
});
test("missing or duplicate migration cannot pass readiness", async () => {
  for (const rows of [
    versions.slice(0, -1),
    versions.filter((x) => x.version !== 10),
    [...versions.slice(0, -1), versions[0]],
  ])
    await assert.rejects(
      verifyReleaseMigrations({ query: async () => ({ rows }) }),
      { code: "MIGRATION_INCOMPLETE" },
    );
});
const env = { NODE_ENV: "development", PAYCHANGU_MODE: "test" };
const id = "00000000-0000-4000-8000-000000000001",
  iid = "00000000-0000-4000-8000-000000000002";
const token = "a".repeat(64);
function fixture({
  badImage = false,
  badRole = false,
  missingCache = false,
} = {}) {
  let role = null;
  const calls = [];
  const request = async (url, options) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    calls.push({ path, method: options.method });
    let status = 200,
      value = {},
      image = false;
    if (options.headers.Origin) status = 403;
    else if (path === "/health/live") value = { status: "ok" };
    else if (path === "/health/ready") value = { status: "ready" };
    else if (path === "/release-unknown-route") status = 404;
    else if (path === "/categories") value = { items: [] };
    else if (path === "/products") value = { items: [{ id, image_id: iid }] };
    else if (path === `/products/${id}`) value = { product: { id } };
    else if (path.endsWith("/similar"))
      value = { method: "similar", items: [] };
    else if (path.includes("/images/")) image = true;
    else if (path === "/auth/login") {
      role = JSON.parse(options.body).email;
      value = { accessToken: token, user: { roles: [role] } };
    } else if (!options.headers.Authorization || !role) status = 401;
    else if (path === "/auth/logout") {
      role = null;
      status = 204;
    } else if (path === "/auth/me") value = { user: { roles: [role] } };
    else if (path === "/buyer/privacy" && role === "buyer")
      value = { personalizationEnabled: true };
    else if (path === "/admin/recommendation-metrics" && role === "admin")
      value = { mode: "test", items: [] };
    else status = badRole ? 200 : 403;
    return new Response(
      status === 204
        ? null
        : image
          ? badImage
            ? "not an image"
            : Buffer.from("RIFF0000WEBP")
          : JSON.stringify(value),
      {
        status,
        headers: {
          "content-type": image ? "image/webp" : "application/json",
          "x-request-id": id,
          ...(missingCache ? {} : { "cache-control": "no-store" }),
        },
      },
    );
  };
  return { request, calls };
}
test("public smoke tests do not create events or payments", async () => {
  const { request, calls } = fixture();
  const r = await verifyReleaseAPI({ request, env, log: () => {} });
  assert.equal(r.images, 1);
  assert.equal(r.roles, 0);
  assert.deepEqual(
    calls.filter((c) => c.method === "POST").map((c) => c.path),
    ["/buyer/interactions"],
  );
});
test("dedicated role sessions verify isolation and logout", async () => {
  const { request, calls } = fixture();
  const credentials = Object.fromEntries(
    ["buyer", "seller", "admin"].flatMap((role) => [
      [`RELEASE_${role.toUpperCase()}_EMAIL`, role],
      [`RELEASE_${role.toUpperCase()}_PASSWORD`, "fixture"],
    ]),
  );
  assert.equal(
    (
      await verifyReleaseAPI({
        request,
        env: { ...env, ...credentials },
        log: () => {},
      })
    ).roles,
    3,
  );
  assert.equal(calls.filter((c) => c.path === "/auth/logout").length, 3);
});
test("wrong environment, invalid image or missing cache headers fail closed", async () => {
  await assert.rejects(
    verifyReleaseAPI({
      request: () => assert.fail(),
      env: { ...env, NODE_ENV: "production" },
    }),
    /Development/,
  );
  for (const options of [{ badImage: true }, { missingCache: true }])
    await assert.rejects(
      verifyReleaseAPI({
        request: fixture(options).request,
        env,
        log: () => {},
      }),
    );
});
test("unexpected cross-role access fails and still logs out", async () => {
  const { request, calls } = fixture({ badRole: true });
  await assert.rejects(
    verifyReleaseAPI({
      request,
      env: {
        ...env,
        RELEASE_BUYER_EMAIL: "buyer",
        RELEASE_BUYER_PASSWORD: "fixture",
      },
      log: () => {},
    }),
    /expected 403/,
  );
  assert.equal(calls.at(-1).path, "/auth/logout");
});
