import test from "node:test";
import assert from "node:assert/strict";
import {
  captureRecoveryLink,
  takeRecoveryToken,
  requestRecovery,
  resetPassword,
  recoveryError,
} from "../src/recovery.js";
const token = "a".repeat(64);
function browser(hash) {
  return {
    location: { hash, pathname: "/" },
    history: {
      replaceState(...args) {
        this.args = args;
      },
    },
  };
}
test("mail fragment becomes clean HashRouter route and token is consumed once", () => {
  const b = browser(`#token=${token}`);
  assert.equal(captureRecoveryLink(b), true);
  assert.deepEqual(b.history.args, [null, "", "/#/reset-password"]);
  assert.equal(takeRecoveryToken(), token);
  assert.equal(takeRecoveryToken(), null);
});
test("duplicate and invalid fragments scrubbed without accepting token", () => {
  for (const hash of [
    `#token=${token}&token=${token}`,
    "#token=bad",
    `#token=${token}&extra=1`,
  ]) {
    const b = browser(hash);
    assert.equal(captureRecoveryLink(b), true);
    assert.equal(takeRecoveryToken(), null);
  }
});
test("normal router navigation unchanged", () => {
  const b = browser("#/shop");
  assert.equal(captureRecoveryLink(b), false);
  assert.equal(b.history.args, undefined);
});
test("forgot request uses only email", async () => {
  await requestRecovery(" a@example.com ", (path, options) => {
    assert.equal(path, "/auth/forgot-password");
    assert.deepEqual(options, {
      method: "POST",
      body: { email: "a@example.com" },
    });
  });
});
test("reset sends exact backend contract", async () => {
  await resetPassword(
    token,
    "long-password-123",
    "long-password-123",
    (path, options) => {
      assert.equal(path, "/auth/reset-password");
      assert.deepEqual(options, {
        method: "POST",
        body: { token, newPassword: "long-password-123" },
      });
    },
  );
});
test("invalid token and mismatched password never send", () => {
  const send = () => assert.fail();
  assert.throws(() =>
    resetPassword("bad", "long-password-123", "long-password-123", send),
  );
  assert.throws(() =>
    resetPassword(token, "long-password-123", "different-password", send),
  );
  assert.throws(() => resetPassword(token, "short", "short", send));
});
test("disabled recovery is not reported as successful", () =>
  assert.match(
    recoveryError({ code: "RECOVERY_UNAVAILABLE" }, false),
    /unavailable/,
  ));
