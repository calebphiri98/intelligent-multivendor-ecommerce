import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  productionCandidate,
  trustCandidateProxy,
  candidateIngress,
} from "../src/release/production.js";
import { databaseIdentity } from "../src/recommendations/runtime.js";
const databaseUrl =
  "postgresql://marketplace_api:fake@ep-candidate.neon.tech/neondb?sslmode=verify-full";
const identity = databaseIdentity(databaseUrl, "marketplace_api");
const config = {
  mode: "production",
  databaseUrl,
  host: "0.0.0.0",
  port: 5000,
  origins: ["https://shop.sample.org"],
};
const env = {
  MARKETPLACE_PRODUCTION_CANDIDATE: "YES",
  IMAGE_STORAGE_PROVIDER: "cloudinary",
  CLOUDINARY_ENABLE_PRODUCTION: "YES",
  PAYCHANGU_MODE: "live",
  PAYCHANGU_ENABLE_LIVE: "NO",
  MARKETPLACE_ENABLE_LIVE_AI: "YES",
  MARKETPLACE_LIVE_DATABASE_ID: identity,
  MARKETPLACE_LIVE_MODEL_DIR: `/app/models/${identity}`,
};
function fixture(t) {
  const d = mkdtempSync(join(tmpdir(), "candidate-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(join(d, "assets"));
  writeFileSync(join(d, "index.html"), "test");
  return d;
}
test("candidate accepts explicit production settings and isolated model directory", (t) => {
  const d = fixture(t);
  assert.deepEqual(productionCandidate(env, config, d), {
    directory: d,
    host: "shop.sample.org",
    identity,
  });
  assert.equal(
    productionCandidate({}, { ...config, mode: "development" }, d),
    null,
  );
});
test("candidate rejects insecure origins, missing opt-in and rehearsal overlap", (t) => {
  const d = fixture(t);
  for (const origin of [
    "http://shop.sample.org",
    "https://localhost",
    "https://127.0.0.1",
    "https://example.com",
    "https://shop.sample.org:5000",
  ])
    assert.throws(() =>
      productionCandidate(env, { ...config, origins: [origin] }, d),
    );
  for (const e of [
    { ...env, MARKETPLACE_PRODUCTION_CANDIDATE: "NO" },
    { ...env, MARKETPLACE_SERVE_STOREFRONT: "YES" },
  ])
    assert.throws(() => productionCandidate(e, config, d));
});
test("candidate rejects payment secrets, live activation and mixed credentials", (t) => {
  const d = fixture(t);
  for (const e of [
    { ...env, PAYCHANGU_SECRET_KEY: "secret" },
    { ...env, PAYCHANGU_ENABLE_LIVE: "YES" },
    { ...env, PAYCHANGU_MODE: "test" },
    { ...env, MARKETPLACE_LIVE_READER_URL: "secret" },
    { ...env, MARKETPLACE_OWNER_URL: "secret" },
    { ...env, MARKETPLACE_LIVE_DATABASE_ID: "wrong" },
    { ...env, MARKETPLACE_LIVE_MODEL_DIR: "/tmp/other" },
  ])
    assert.throws(() => productionCandidate(e, config, d));
});
test("only immediate fixed proxy is trusted", () => {
  assert.equal(trustCandidateProxy("172.29.73.2", 0), true);
  assert.equal(trustCandidateProxy("::ffff:172.29.73.2", 0), true);
  assert.equal(trustCandidateProxy("172.29.73.2", 1), false);
  assert.equal(trustCandidateProxy("172.29.73.3", 0), false);
});
function request(ip, headers = {}, path = "/", method = "GET") {
  return {
    socket: { remoteAddress: ip },
    get: (k) => headers[k],
    path,
    method,
  };
}
function check(req) {
  let accepted = false,
    status;
  candidateIngress({ host: "shop.sample.org" })(
    req,
    {
      status(s) {
        status = s;
        return this;
      },
      json() {},
    },
    () => (accepted = true),
  );
  return { accepted, status };
}
const headers = {
  "x-forwarded-for": "203.0.113.9",
  "x-forwarded-proto": "https",
  host: "shop.sample.org",
};
test("ingress requires trusted socket, exact host, HTTPS and one IP", () => {
  assert.equal(check(request("172.29.73.2", headers)).accepted, true);
  for (const req of [
    request("172.29.73.4", headers),
    request("172.29.73.2", {
      ...headers,
      "x-forwarded-for": "203.0.113.9, 127.0.0.1",
    }),
    request("172.29.73.2", { ...headers, "x-forwarded-proto": "http" }),
    request("172.29.73.2", { ...headers, host: "evil.example" }),
    request("172.29.73.2", {}),
  ])
    assert.equal(check(req).status, 403);
});
test("loopback bypass only for health GET", () => {
  assert.equal(
    check(request("127.0.0.1", {}, "/api/v1/health/ready")).accepted,
    true,
  );
  assert.equal(check(request("127.0.0.1", {}, "/")).status, 403);
  assert.equal(
    check(request("127.0.0.1", {}, "/api/v1/health/ready", "POST")).status,
    403,
  );
});
