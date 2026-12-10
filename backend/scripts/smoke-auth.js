// Intentional integration test: creates two synthetic accounts on the selected development database.
// Never run against a customer production database. No email delivery is triggered.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
const base = "http://127.0.0.1:5000/api/v1/auth";
async function call(path, method = "GET", body, token, expected = 200) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  assert.equal(
    res.status,
    expected,
    `${method} ${path}: expected ${expected}, got ${res.status}`,
  );
  return res.status === 204 ? null : res.json();
}
try {
  const suffix = randomUUID(),
    email = `buyer-${suffix}@example.invalid`,
    password = randomBytes(24).toString("hex"),
    newPassword = randomBytes(24).toString("hex");
  await call("/me", "GET", undefined, undefined, 401);
  await call("/register/admin", "POST", {}, undefined, 404);
  await call(
    "/register/buyer",
    "POST",
    { email, password, fullName: "Demo Buyer", role: "admin" },
    undefined,
    400,
  );
  const buyer = await call(
    "/register/buyer",
    "POST",
    { email, password, fullName: "Demo Buyer" },
    undefined,
    201,
  );
  assert.deepEqual(buyer.user.roles, ["buyer"]);
  assert.ok(!("password_hash" in buyer.user));
  await call(
    "/register/buyer",
    "POST",
    { email, password, fullName: "Demo Buyer" },
    undefined,
    409,
  );
  const seller = await call(
    "/register/seller",
    "POST",
    {
      email: `seller-${suffix}@example.invalid`,
      password,
      fullName: "Demo Seller",
      businessName: "Demo Shop",
      district: "Blantyre",
    },
    undefined,
    201,
  );
  assert.deepEqual(seller.user.roles, ["seller"]);
  assert.equal(seller.user.seller_status, "pending");
  await call("/logout", "POST", undefined, seller.accessToken, 204);
  await call(
    "/login",
    "POST",
    { email, password: "wrong-password" },
    undefined,
    401,
  );
  const login = await call("/login", "POST", { email, password });
  const changed = await call(
    "/me",
    "PATCH",
    { fullName: "Demo Buyer Updated" },
    login.accessToken,
  );
  assert.equal(changed.user.full_name, "Demo Buyer Updated");
  const rotated = await call("/refresh", "POST", {
    refreshToken: login.refreshToken,
  });
  await call("/me", "GET", undefined, login.accessToken, 401);
  await call(
    "/refresh",
    "POST",
    { refreshToken: login.refreshToken },
    undefined,
    401,
  );
  await call("/me", "GET", undefined, rotated.accessToken, 401);
  const again = await call("/login", "POST", { email, password });
  await call(
    "/change-password",
    "POST",
    { currentPassword: password, newPassword },
    again.accessToken,
    204,
  );
  await call("/me", "GET", undefined, again.accessToken, 401);
  await call("/me", "GET", undefined, buyer.accessToken, 401);
  await call("/login", "POST", { email, password }, undefined, 401);
  const final = await call("/login", "POST", { email, password: newPassword });
  await call("/logout", "POST", undefined, final.accessToken, 204);
  await call("/me", "GET", undefined, final.accessToken, 401);
  console.log(
    "PASS: live authentication smoke checks completed. Two synthetic accounts remain in development database.",
  );
} catch (e) {
  console.error("FAIL: authentication smoke check", e.message);
  process.exitCode = 1;
}
