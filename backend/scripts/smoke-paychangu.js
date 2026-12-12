// Sandbox only. Creates synthetic records, never submits a real charge or uses live checkout.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
const base = "http://127.0.0.1:5000/api/v1",
  sessions = [];
let orderId, rl;
async function call(path, method = "GET", body, token, expected = 200) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(25000),
  });
  assert.equal(
    r.status,
    expected,
    `${method} ${path}: expected ${expected}, got ${r.status}`,
  );
  return r.status === 204 ? null : r.json();
}
try {
  const email = process.env.MARKETPLACE_SMOKE_ADMIN_EMAIL,
    password = process.env.MARKETPLACE_SMOKE_ADMIN_PASSWORD;
  if (!email || !password)
    throw new Error("Admin credentials required via environment");
  const admin = await call("/auth/login", "POST", { email, password }),
    at = admin.accessToken;
  sessions.push(at);
  assert.ok(admin.user.roles.includes("admin"));
  const suffix = randomUUID().slice(0, 8),
    pw = randomBytes(24).toString("hex");
  const reg = async (role, n) => {
    const x = await call(
      `/auth/register/${role}`,
      "POST",
      {
        email: `paychangu-${role}-${suffix}-${n}@example.invalid`,
        password: pw,
        fullName: `PayChangu test ${role}`,
        ...(role === "seller"
          ? { businessName: `PayChangu Test ${suffix}`, district: "Blantyre" }
          : {}),
      },
      undefined,
      201,
    );
    sessions.push(x.accessToken);
    return x.accessToken;
  };
  const b = await reg("buyer", 1),
    other = await reg("buyer", 2),
    s = await reg("seller", 1);
  const sid = (await call("/sellers/me", "GET", undefined, s)).seller.id;
  await call(`/admin/sellers/${sid}/status`, "POST", { action: "approve" }, at);
  const cat = (
    await call(
      "/admin/categories",
      "POST",
      { name: `PayChangu test ${suffix}`, slug: `paychangu-test-${suffix}` },
      at,
      201,
    )
  ).category;
  const p = (
    await call(
      "/seller/products",
      "POST",
      {
        categoryId: cat.id,
        name: `Sandbox item ${suffix}`,
        skus: [{ skuCode: "DEFAULT", price: "1000.00", stock: 5 }],
      },
      s,
      201,
    )
  ).product;
  await call(`/seller/products/${p.id}/submit`, "POST", {}, s);
  await call(
    `/admin/products/${p.id}/status`,
    "POST",
    { action: "approve" },
    at,
  );
  const address = (
    await call(
      "/buyer/addresses",
      "POST",
      {
        recipient: "Synthetic Buyer",
        phone: "0000000000",
        district: "Blantyre",
        cityOrArea: "Test",
        addressLine: "Synthetic address",
      },
      b,
      201,
    )
  ).address;
  const sku = p.skus[0].id;
  await call(`/buyer/cart/items/${sku}`, "PUT", { quantity: 1 }, b);
  const o = (
    await call(
      "/buyer/checkout",
      "POST",
      {
        requestKey: randomUUID(),
        addressId: address.id,
        fulfillment: "delivery",
        lines: [{ skuId: sku, quantity: 1, unitPrice: "1000.00" }],
      },
      b,
      201,
    )
  ).order;
  orderId = o.id;
  console.log("Synthetic order ID:", orderId);
  const path = `/buyer/orders/${orderId}/payment`;
  await call(path + "/initiate", "POST", {}, other, 404);
  await call(path + "/initiate", "POST", { amount: 1 }, b, 400);
  const payment = (await call(path + "/initiate", "POST", {}, b)).payment;
  assert.equal(payment.mode, "test", "STOP: sandbox configuration required");
  assert.equal(
    new URL(payment.checkoutUrl).hostname,
    "test-checkout.paychangu.com",
  );
  assert.equal(payment.amount, "1000.00");
  assert.equal(payment.status, "pending");
  const repeat = (await call(path + "/initiate", "POST", {}, b)).payment;
  assert.equal(repeat.txRef, payment.txRef);
  assert.equal(repeat.checkoutUrl, payment.checkoutUrl);
  await call(
    `/buyer/order-groups/${o.groups[0].id}/cancel`,
    "POST",
    { reason: "Unsafe cancellation test" },
    b,
    409,
  );
  await call(path + "/verify", "POST", {}, other, 404);
  console.log(
    "PASS: sandbox link, fixed amount, duplicate initiation, order isolation, cancellation protection.",
  );
  console.log(
    "Open this SANDBOX link in your browser using PayChangu test methods only:\n" +
      payment.checkoutUrl,
  );
  rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    "After completing the sandbox checkout, type VERIFY (or press Enter to stop): ",
  );
  if (answer !== "VERIFY") {
    console.log(
      "Payment not confirmed. Use administrator verification later with order ID:",
      orderId,
    );
    process.exitCode = 2;
  } else {
    const verified = (await call(path + "/verify", "POST", {}, b)).payment;
    assert.equal(
      verified.status,
      "paid",
      "Payment not yet confirmed by provider",
    );
    assert.equal(
      (await call(path + "/verify", "POST", {}, b)).payment.status,
      "paid",
    );
    const detail = (await call(`/buyer/orders/${orderId}`, "GET", undefined, b))
      .order;
    assert.equal(detail.payments.filter((x) => x.status === "paid").length, 1);
    assert.equal(
      (await call(`/admin/orders/${orderId}/payment`, "GET", undefined, at))
        .payment.status,
      "paid",
    );
    console.log(
      "PASS: verified sandbox payment, repeated verification and persisted paid status.",
    );
    // Retain synthetic paid order for audit; deactivate catalogue fixtures only.
    await call(`/seller/products/${p.id}/archive`, "POST", {}, s);
    await call(
      `/admin/sellers/${sid}/status`,
      "POST",
      { action: "suspend", reason: "Sandbox payment test complete" },
      at,
    );
    await call(`/admin/categories/${cat.id}`, "PATCH", { active: false }, at);
  }
} catch (e) {
  console.error("FAIL: sandbox payment smoke test", e.message);
  if (orderId) console.error("Reconcile synthetic order:", orderId);
  process.exitCode = 1;
} finally {
  rl?.close();
  for (const token of sessions) {
    try {
      await call("/auth/logout", "POST", undefined, token, 204);
    } catch {
      console.error("Session cleanup failed; token will expire.");
      process.exitCode = 1;
    }
  }
}
