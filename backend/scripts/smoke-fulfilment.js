// Reuses an existing verified synthetic PayChangu sandbox order; never initiates a charge.
import assert from "node:assert/strict";
const base = "http://127.0.0.1:5000/api/v1";
let token;
async function call(path, method = "GET", body, expected = 200) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(
    r.status,
    expected,
    `${method} ${path}: expected ${expected}, got ${r.status}`,
  );
  return r.status === 204 ? null : r.json();
}
try {
  const {
    MARKETPLACE_SMOKE_ADMIN_EMAIL: email,
    MARKETPLACE_SMOKE_ADMIN_PASSWORD: password,
    MARKETPLACE_SMOKE_ORDER_ID: oid,
  } = process.env;
  if (!email || !password || !oid)
    throw new Error(
      "Administrator credentials and existing synthetic order ID required",
    );
  const login = await call("/auth/login", "POST", { email, password });
  token = login.accessToken;
  assert.ok(login.user.roles.includes("admin"));
  const p = (await call(`/admin/orders/${oid}/payment`)).payment;
  assert.equal(p.mode, "test");
  assert.equal(p.status, "paid");
  // Admin order listing is paginated and scoped to seller groups. Look up the existing order without changing payment.
  let groups = [];
  for (let offset = 0; offset <= 10000; offset += 25) {
    const x = await call(`/admin/orders?limit=25&offset=${offset}`);
    groups.push(...x.items.filter((g) => g.order_id === oid));
    if (x.items.length < 25) break;
  }
  assert.equal(groups.length, 1, "Expected one synthetic seller group");
  const path = `/admin/order-groups/${groups[0].id}/fulfilment`;
  let g = (await call(path)).group;
  assert.equal(g.payment_eligible, true);
  assert.equal(g.fulfillment_method, "delivery");
  assert.equal(g.recipient, "Synthetic Buyer");
  assert.ok(
    g.items.length &&
      g.items.every((i) => i.product_name.startsWith("Sandbox item ")),
    "Refusing to modify a non-synthetic order",
  );
  const states = [
    "pending",
    "confirmed",
    "processing",
    "ready",
    "dispatched",
    "delivered",
  ];
  assert.ok(states.includes(g.status));
  if (g.status === "pending")
    await call(
      path,
      "POST",
      {
        expectedStatus: "pending",
        status: "ready",
        reason: "Synthetic invalid transition test",
      },
      409,
    );
  while (g.status !== "delivered") {
    const prev = g.status,
      status = states[states.indexOf(prev) + 1];
    g = (
      await call(path, "POST", {
        expectedStatus: prev,
        status,
        reason: "Synthetic sandbox fulfilment test; no physical delivery",
        ...(status === "dispatched"
          ? { carrier: "Synthetic carrier", trackingReference: "TEST-ONLY" }
          : {}),
      })
    ).group;
    assert.equal(g.status, status);
  }
  const stored = (await call(path)).group;
  assert.equal(stored.status, "delivered");
  assert.ok(stored.shipment.dispatched_at && stored.shipment.delivered_at);
  assert.ok(stored.history.some((h) => h.to_status === "delivered"));
  assert.equal(
    (await call(`/admin/orders/${oid}/payment`)).payment.status,
    "paid",
  );
  console.log(
    "PASS: existing sandbox order fulfilled, shipment and status history persisted; no new payment initiated.",
  );
} catch (e) {
  console.error("FAIL: fulfilment smoke test", e.message);
  process.exitCode = 1;
} finally {
  if (token) {
    try {
      await call("/auth/logout", "POST", undefined, 204);
    } catch {
      console.error("Session cleanup failed");
      process.exitCode = 1;
    }
  }
}
