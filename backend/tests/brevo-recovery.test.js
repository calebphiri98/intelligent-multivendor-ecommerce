import test from "node:test";
import assert from "node:assert/strict";
import { configureRecovery } from "../src/auth/mail.js";
const env = {
  EMAIL_PROVIDER: "brevo",
  BREVO_API_KEY: "fake-test-key",
  EMAIL_FROM: "sender@example.org",
  EMAIL_FROM_NAME: "OmniShop AI",
  PASSWORD_RESET_URL: "http://127.0.0.1:5173/",
  CORS_ORIGIN: "http://127.0.0.1:5173",
};
test("Brevo sends reset link with correct fragment and sender", async () => {
  let calls = 0;
  const send = await configureRecovery(env, async (url, options) => {
    calls++;
    assert.equal(url, "https://api.brevo.com/v3/smtp/email");
    assert.equal(options.headers["api-key"], "fake-test-key");
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    assert.deepEqual(body.sender, {
      email: env.EMAIL_FROM,
      name: env.EMAIL_FROM_NAME,
    });
    assert.deepEqual(body.to, [{ email: "buyer@example.org" }]);
    assert.ok(body.textContent.includes("http://127.0.0.1:5173/#token=abc"));
    assert.ok(body.htmlContent.includes("#token=abc"));
    return new Response(JSON.stringify({ messageId: "test" }), { status: 201 });
  });
  await send({ email: "buyer@example.org", token: "abc" });
  assert.equal(calls, 1);
});
test("missing configuration and mixed providers fail closed", async () => {
  for (const e of [
    { ...env, BREVO_API_KEY: "" },
    { ...env, SMTP_HOST: "smtp.example.org" },
    { ...env, EMAIL_PROVIDER: "" },
  ])
    await assert.rejects(configureRecovery(e));
});
test("unsafe and mismatched recovery URLs fail closed", async () => {
  for (const e of [
    { ...env, PASSWORD_RESET_URL: "http://example.org/" },
    { ...env, PASSWORD_RESET_URL: "https://example.org/" },
    { ...env, PASSWORD_RESET_URL: "http://127.0.0.1:5173/#bad" },
    { ...env, NODE_ENV: "production" },
    { ...env, HOST: "0.0.0.0" },
  ])
    await assert.rejects(configureRecovery(e));
  assert.equal(
    typeof (await configureRecovery({
      ...env,
      NODE_ENV: "production",
      PASSWORD_RESET_URL: "https://shop.example.org/",
      CORS_ORIGIN: "https://shop.example.org",
    })),
    "function",
  );
});
test("provider failure does not expose API key or provider body", async () => {
  for (const fetcher of [
    async () => new Response("fake-test-key", { status: 401 }),
    async () => {
      throw new Error("fake-test-key");
    },
    async () => new Response("{}", { status: 201 }),
  ]) {
    const send = await configureRecovery(env, fetcher);
    await assert.rejects(send({ email: "buyer@example.org", token: "abc" }), {
      message: "Password recovery email delivery failed",
    });
  }
});
