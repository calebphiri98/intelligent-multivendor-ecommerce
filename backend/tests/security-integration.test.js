import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
async function withApp(options, fn) {
  const server = createApp({
    origins: ["http://localhost:5173"],
    checkDatabase: async () => {},
    ...options,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api/v1`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}
test("assembled API retains security headers and rejects untrusted origins", () =>
  withApp({}, async (base) => {
    const r = await fetch(base);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.ok(r.headers.get("x-request-id"));
    assert.equal(r.headers.get("x-powered-by"), null);
    const denied = await fetch(base, {
      headers: { Origin: "https://untrusted.invalid" },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("cache-control"), "no-store");
  }));
test("assembled API throttles before handlers and ignores spoofed forwarded IPs", () =>
  withApp({ securityOptions: { limit: 2 } }, async (base) => {
    for (let i = 0; i < 2; i++)
      assert.equal(
        (
          await fetch(base, {
            headers: { "X-Forwarded-For": `192.0.2.${i + 1}` },
          })
        ).status,
        200,
      );
    const r = await fetch(base, {
      headers: {
        Origin: "http://localhost:5173",
        "X-Forwarded-For": "192.0.2.3",
      },
    });
    assert.equal(r.status, 429);
    assert.equal(
      r.headers.get("access-control-allow-origin"),
      "http://localhost:5173",
    );
    assert.ok(r.headers.get("retry-after"));
    assert.match(
      r.headers.get("access-control-expose-headers"),
      /Retry-After/i,
    );
    assert.equal((await r.json()).error.code, "RATE_LIMITED");
  }));
test("assembled API rejects compressed or oversized JSON without leaking input", () =>
  withApp({}, async (base) => {
    const a = await fetch(base + "/anything", {
      method: "POST",
      headers: {
        "Content-Encoding": "gzip",
        "Content-Type": "application/json",
      },
      body: "private-value",
    });
    assert.equal(a.status, 415);
    assert.doesNotMatch(await a.text(), /private-value/);
    const b = await fetch(base + "/anything", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: "x".repeat(103000) }),
    });
    assert.equal(b.status, 413);
    assert.equal(b.headers.get("cache-control"), "no-store");
  }));
test("webhook remains raw and available when ordinary request budget is exhausted", () => {
  let called = 0;
  const body = '{"test": true}';
  return withApp(
    {
      securityOptions: { limit: 1, webhookLimit: 1 },
      paymentService: {
        webhook: async (raw, signature) => {
          called++;
          assert.ok(Buffer.isBuffer(raw));
          assert.equal(raw.toString(), body);
          assert.equal(signature, "synthetic");
        },
      },
    },
    async (base) => {
      assert.equal((await fetch(base)).status, 200);
      assert.equal((await fetch(base)).status, 429);
      const send = () =>
        fetch(base + "/payments/paychangu/webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            signature: "synthetic",
          },
          body,
        });
      assert.equal((await send()).status, 200);
      assert.equal((await send()).status, 429);
      assert.equal(called, 1);
    },
  );
});
