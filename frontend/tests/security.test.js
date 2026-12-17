import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { passwordChangeBody, passwordChangeError } from "../src/security.js";
test("password change sends exact backend contract without confirmation", () => {
  assert.deepEqual(
    passwordChangeBody("old password", "new password 123", "new password 123"),
    { currentPassword: "old password", newPassword: "new password 123" },
  );
});
test("password change rejects missing, short, mismatched, reused and oversized passwords", () => {
  for (const args of [
    ["", "new password 123", "new password 123"],
    ["old", "short", "short"],
    ["old", "new password 123", "other"],
    ["same password", "same password", "same password"],
    ["old", "😀".repeat(65), "😀".repeat(65)],
  ])
    assert.throws(() => passwordChangeBody(...args));
});
test("password change maps errors without reflecting server details", () => {
  assert.match(
    passwordChangeError({ status: 401, message: "secret" }),
    /incorrect or/,
  );
  assert.match(passwordChangeError({ status: 429 }), /Too many/);
  assert.doesNotMatch(
    passwordChangeError({ status: 500, message: "secret" }),
    /secret/,
  );
});
test("all three protected workspaces link to shared account security", () => {
  const src = (n) =>
    readFileSync(new URL(`../src/${n}`, import.meta.url), "utf8");
  assert.match(
    src("App.jsx"),
    /path=["']\/account\/security["']\s+element=\{\s*<BuyerOnly>\s*<AccountLayout>\s*<AccountSecurity\s*\/>\s*<\/AccountLayout>\s*<\/BuyerOnly>/,
  );
  for (const [name, role] of [
    ["AdminPortal.jsx", "admin"],
    ["SellerPortal.jsx", "seller"],
  ]) {
    assert.ok(src(name).includes(`/${role}/security`));
    assert.match(
      src(name),
      /path=["']security["']\s+element=\{\s*<AccountSecurity\s*\/>\s*\}/,
    );
  }
  assert.ok(src("BuyerAccount.jsx").includes("/account/security"));
  assert.ok(src("auth.jsx").includes('clear("Password changed successfully.'));
});
