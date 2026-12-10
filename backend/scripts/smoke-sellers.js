// Development only. Creates a synthetic seller and buyer; final seller state is suspended if all tests pass.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
const base = "http://127.0.0.1:5000/api/v1";
const sessions = [];
async function call(path, method = "GET", body, token, expected = 200) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(
    res.status,
    expected,
    `${method} ${path}: expected ${expected}, got ${res.status}`,
  );
  return res.status === 204 ? null : res.json();
}
try {
  const email = process.env.MARKETPLACE_SMOKE_ADMIN_EMAIL,
    password = process.env.MARKETPLACE_SMOKE_ADMIN_PASSWORD;
  if (!email || !password)
    throw new Error("Admin credentials required via environment");
  const a = await call("/auth/login", "POST", { email, password });
  sessions.push(a.accessToken);
  assert.ok(a.user.roles.includes("admin"));
  const suffix = randomUUID(),
    pw = randomBytes(24).toString("hex");
  const s = await call(
    "/auth/register/seller",
    "POST",
    {
      email: `seller-test-${suffix}@example.invalid`,
      password: pw,
      fullName: "Seller lifecycle test",
      businessName: "Lifecycle Test Shop " + suffix.slice(0, 8),
      district: "Blantyre",
    },
    undefined,
    201,
  );
  sessions.push(s.accessToken);
  const b = await call(
    "/auth/register/buyer",
    "POST",
    {
      email: `buyer-test-${suffix}@example.invalid`,
      password: pw,
      fullName: "Seller module test buyer",
    },
    undefined,
    201,
  );
  sessions.push(b.accessToken);
  const st = s.accessToken,
    at = a.accessToken,
    bt = b.accessToken;
  const own = (await call("/sellers/me", "GET", undefined, st)).seller;
  const id = own.id,
    slug = own.slug;
  const pub = `/sellers/storefront/${slug}`,
    status = `/admin/sellers/${id}/status`;
  assert.equal(own.status, "pending");
  await call(pub, "GET", undefined, undefined, 404);
  await call("/sellers/me", "GET", undefined, undefined, 401);
  await call("/sellers/me", "GET", undefined, bt, 403);
  await call(status, "POST", { action: "approve" }, st, 403);
  await call(status, "POST", { action: "approve" }, bt, 403);
  await call("/sellers/me", "PATCH", { status: "approved" }, st, 400);
  assert.equal(
    (
      await call(
        "/sellers/me",
        "PATCH",
        { description: "Development test only" },
        st,
      )
    ).seller.description,
    "Development test only",
  );
  assert.ok(
    (
      await call(
        "/admin/sellers?status=pending&q=" +
          encodeURIComponent(suffix.slice(0, 8)),
        "GET",
        undefined,
        at,
      )
    ).items.some((x) => x.id === id),
  );
  await call(status, "POST", { action: "reject" }, at, 400);
  assert.equal(
    (
      await call(
        status,
        "POST",
        { action: "reject", reason: "Synthetic rejection test" },
        at,
      )
    ).seller.status,
    "rejected",
  );
  await call(pub, "GET", undefined, undefined, 404);
  assert.equal(
    (await call("/sellers/me/resubmit", "POST", {}, st)).seller.status,
    "pending",
  );
  assert.equal(
    (await call(status, "POST", { action: "approve" }, at)).seller.status,
    "approved",
  );
  const publicSeller = (await call(pub)).seller;
  assert.equal(publicSeller.id, id);
  for (const k of [
    "contact_email",
    "contact_phone",
    "user_id",
    "review_note",
    "reviewed_by",
  ])
    assert.ok(!(k in publicSeller));
  assert.ok(
    (
      await call("/sellers?q=" + encodeURIComponent(suffix.slice(0, 8)))
    ).items.some((x) => x.id === id),
  );
  await call(status, "POST", { action: "approve" }, at, 409);
  const dashboard = await call("/sellers/me/dashboard", "GET", undefined, st);
  assert.equal(dashboard.seller_id, id);
  assert.equal(Number(dashboard.product_count), 0);
  assert.equal(
    (
      await call(
        status,
        "POST",
        { action: "suspend", reason: "Synthetic suspension test" },
        at,
      )
    ).seller.status,
    "suspended",
  );
  await call(pub, "GET", undefined, undefined, 404);
  await call("/sellers/me", "PATCH", { description: "blocked" }, st, 403);
  assert.equal(
    (await call(status, "POST", { action: "reactivate" }, at)).seller.status,
    "approved",
  );
  await call(pub);
  assert.equal(
    (
      await call(
        status,
        "POST",
        { action: "suspend", reason: "Synthetic test finished" },
        at,
      )
    ).seller.status,
    "suspended",
  );
  await call(pub, "GET", undefined, undefined, 404);
  console.log(
    "PASS: seller lifecycle, permissions, visibility, profile and dashboard checks. Synthetic accounts remain; test seller is suspended.",
  );
} catch (e) {
  console.error("FAIL: seller smoke test", e.message);
  process.exitCode = 1;
} finally {
  for (const token of sessions) {
    try {
      await call("/auth/logout", "POST", undefined, token, 204);
    } catch {
      console.error("Session cleanup failed; token will expire.");
      process.exitCode = 1;
    }
  }
}
