import test from "node:test";
import assert from "node:assert/strict";
import {
  hashPassword,
  verifyPassword,
  tokenHash,
  newToken,
  passwordField,
  AuthError,
} from "../src/auth/security.js";
import { createApp } from "../src/app.js";
import { requireRole } from "../src/auth/routes.js";
import { createAuthService } from "../src/auth/service.js";
import { configureRecovery } from "../src/auth/mail.js";
test("scrypt salts and correct/wrong passwords", async () => {
  const a = await hashPassword("example-password-123"),
    b = await hashPassword("example-password-123");
  assert.notEqual(a, b);
  assert.equal(await verifyPassword("example-password-123", a), true);
  assert.equal(await verifyPassword("incorrect", a), false);
  assert.equal(await verifyPassword("incorrect", undefined), false);
});
test("opaque tokens are random and hashes are deterministic", () => {
  const a = newToken(),
    b = newToken();
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.notEqual(a, b);
  assert.equal(tokenHash(a), tokenHash(a));
  assert.notEqual(tokenHash(a), a);
});
test("short passwords rejected", () =>
  assert.throws(() => passwordField("weak", true), AuthError));
test("registration cannot inject roles", async () => {
  const service = createAuthService({});
  await assert.rejects(service.register({ role: "admin" }, "buyer"), AuthError);
});
test("role middleware denies buyer from admin route", () =>
  requireRole("admin")({ auth: { user: { roles: ["buyer"] } } }, {}, (e) =>
    assert.equal(e.status, 403),
  ));
test("role middleware permits administrator", () =>
  requireRole("admin")({ auth: { user: { roles: ["admin"] } } }, {}, (e) =>
    assert.equal(e, undefined),
  ));
test("unconfigured recovery is disabled", async () =>
  assert.equal(await configureRecovery({}), null));
test("partial SMTP config fails closed", async () =>
  assert.rejects(configureRecovery({ SMTP_HOST: "example.invalid" })));
test("authentication routes and protected access with mocked service", async () => {
  const t = newToken(),
    user = { id: "test", roles: ["buyer"] };
  const service = {
    register: async (_b, r) => ({ user: { roles: [r] } }),
    authenticate: async (raw) => {
      assert.equal(raw, t);
      return { user, sessionId: "session" };
    },
    login: async () => {
      throw new AuthError(
        401,
        "UNAUTHENTICATED",
        "Invalid credentials or session",
      );
    },
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService: service,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/auth`;
  try {
    assert.equal((await fetch(base + "/me")).status, 401);
    const me = await fetch(base + "/me", {
      headers: { Authorization: `Bearer ${t}` },
    });
    assert.equal(me.status, 200);
    assert.equal(me.headers.get("cache-control"), "no-store");
    assert.deepEqual(await me.json(), { user });
    const reg = await fetch(base + "/register/seller", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(reg.status, 201);
    assert.deepEqual(await reg.json(), { user: { roles: ["seller"] } });
    assert.equal(
      (await fetch(base + "/register/admin", { method: "POST" })).status,
      404,
    );
    assert.equal(
      (await fetch(base + "/login", { method: "POST" })).status,
      401,
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});
