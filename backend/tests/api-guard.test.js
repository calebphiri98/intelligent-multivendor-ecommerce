import test from "node:test";
import assert from "node:assert/strict";
import { apiGuard } from "../src/middleware/api-guard.js";
function call(
  guard,
  { ip = "127.0.0.1", path = "/products", encoding, forwarded } = {},
) {
  const headers = {};
  let error,
    count = 0;
  guard(
    { ip, path, get: (n) => (n === "Content-Encoding" ? encoding : forwarded) },
    {
      set: (n, v) => {
        headers[n] = v;
      },
    },
    (e) => {
      count++;
      error = e;
    },
  );
  assert.equal(count, 1);
  return { status: error?.status ?? 200, headers, code: error?.code };
}
test("API guard enforces fixed windows and retry hints", () => {
  let t = 0;
  const g = apiGuard({ limit: 2, windowMs: 60000, now: () => t });
  assert.equal(call(g).status, 200);
  assert.equal(call(g).status, 200);
  assert.deepEqual(call(g), {
    status: 429,
    headers: { "Retry-After": "60" },
    code: "RATE_LIMITED",
  });
  t = 59000;
  assert.equal(call(g).headers["Retry-After"], "1");
  t = 60000;
  assert.equal(call(g).status, 200);
});
test("API guard isolates direct peer budgets and ignores forwarding values", () => {
  const g = apiGuard({ limit: 1 });
  assert.equal(call(g, { forwarded: "one" }).status, 200);
  assert.equal(call(g, { forwarded: "two" }).status, 429);
  assert.equal(call(g, { ip: "127.0.0.2" }).status, 200);
});
test("API guard separates provider webhook budget", () => {
  const g = apiGuard({ limit: 1, webhookLimit: 2 });
  const path = "/payments/paychangu/webhook";
  assert.equal(call(g).status, 200);
  assert.equal(call(g).status, 429);
  assert.equal(call(g, { path }).status, 200);
  assert.equal(call(g, { path: path.toUpperCase() + "/" }).status, 200);
  assert.equal(call(g, { path }).status, 429);
});
test("API guard rejects compressed bodies without calling business code", () => {
  const g = apiGuard({ limit: 1 });
  for (const encoding of ["gzip", "br", "deflate", "identity,gzip"])
    assert.equal(call(g, { encoding }).status, 415);
  assert.equal(call(g, { encoding: "identity" }).status, 200);
});
test("API guard bounds memory and recovers after expiry", () => {
  let t = 0;
  const g = apiGuard({ capacity: 2, windowMs: 1000, now: () => t });
  assert.equal(call(g, { ip: "a" }).status, 200);
  assert.equal(call(g, { ip: "b" }).status, 200);
  assert.equal(call(g, { ip: "c" }).status, 503);
  assert.equal(call(g, { ip: "a" }).status, 200);
  t = 1000;
  assert.equal(call(g, { ip: "c" }).status, 200);
});
test("API guard rejects invalid configuration", () => {
  for (const v of [0, -1, 1.5, Infinity, NaN])
    assert.throws(() => apiGuard({ limit: v }), TypeError);
});
