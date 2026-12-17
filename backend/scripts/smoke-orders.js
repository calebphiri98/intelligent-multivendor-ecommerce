// Development only. Creates isolated synthetic accounts, products and a category.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
const base = "http://127.0.0.1:5000/api/v1",
  sessions = [];
async function call(path, method = "GET", body, token, expected = 200) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
  if (
    process.env.NODE_ENV === "production" ||
    process.env.OMNISHOP_ISOLATED_ORDERS !== "YES"
  )
    throw new Error(
      "Use a disposable local test database and explicitly enable OMNISHOP_ISOLATED_ORDERS",
    );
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
        email: `checkout-${role}-${suffix}-${n}@example.invalid`,
        password: pw,
        fullName: `Checkout test ${role}`,
        ...(role === "seller"
          ? { businessName: `Checkout ${suffix}-${n}`, district: "Blantyre" }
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
    s1 = await reg("seller", 1),
    s2 = await reg("seller", 2);
  const sellers = [];
  for (const token of [s1, s2]) {
    const id = (await call("/sellers/me", "GET", undefined, token)).seller.id;
    sellers.push({ id, token });
    await call(
      `/admin/sellers/${id}/status`,
      "POST",
      { action: "approve" },
      at,
    );
  }
  const cat = (
    await call(
      "/seller/categories",
      "POST",
      { name: `Checkout test ${suffix}` },
      s1,
      201,
    )
  ).category;
  const products = [];
  for (const [i, s] of sellers.entries()) {
    const p = (
      await call(
        "/seller/products",
        "POST",
        {
          categoryId: cat.id,
          name: `Checkout test item ${suffix}-${i}`,
          skus: [
            {
              skuCode: "DEFAULT",
              price: i ? "5000.00" : "10000.00",
              ...(i ? {} : { salePrice: "8000.00" }),
              stock: 5,
            },
          ],
        },
        s.token,
        201,
      )
    ).product;
    products.push(p);
    await call(`/seller/products/${p.id}/submit`, "POST", {}, s.token);
    await call(
      `/admin/products/${p.id}/status`,
      "POST",
      { action: "approve" },
      at,
    );
  }
  const [p, q] = products,
    k = p.skus[0].id,
    l = q.skus[0].id;
  const addr = {
    recipient: "Synthetic Buyer",
    phone: "0000000000",
    district: "Blantyre",
    cityOrArea: "Test",
    addressLine: "Synthetic address",
  };
  const address = (await call("/buyer/addresses", "POST", addr, b, 201))
    .address;
  const foreign = (await call("/buyer/addresses", "POST", addr, other, 201))
    .address;
  assert.equal(
    (await call("/buyer/addresses", "GET", undefined, b)).items.length,
    1,
  );
  await call(`/buyer/cart/items/${k}`, "PUT", { quantity: 2 }, b);
  await call(`/buyer/cart/items/${l}`, "PUT", { quantity: 1 }, b);
  const quote = {
    requestKey: randomUUID(),
    addressId: address.id,
    fulfillment: "delivery",
    lines: [
      { skuId: k, quantity: 2, unitPrice: "8000.00" },
      { skuId: l, quantity: 1, unitPrice: "5000.00" },
    ],
  };
  const place = (data, token = b, status = 201) =>
    call("/buyer/checkout", "POST", data, token, status);
  await place(quote, s1, 403);
  await place({ ...quote, addressId: foreign.id }, b, 409);
  await place(
    {
      ...quote,
      lines: [{ ...quote.lines[0], unitPrice: "7999.00" }, quote.lines[1]],
    },
    b,
    409,
  );
  assert.equal(
    (await call("/buyer/cart", "GET", undefined, b)).items.length,
    2,
  );
  assert.equal(
    (await call(`/seller/products/${p.id}/skus`, "GET", undefined, s1)).items[0]
      .stock,
    5,
  );
  // Cart became unavailable since the quote was obtained; entire transaction must roll back.
  await call(
    `/seller/products/${q.id}/skus/${l}/stock`,
    "POST",
    { expectedStock: 5, newStock: 0, reason: "Checkout stock test" },
    s2,
  );
  await place(quote, b, 409);
  assert.equal(
    (await call("/buyer/cart", "GET", undefined, b)).items.length,
    2,
  );
  assert.equal(
    (await call(`/seller/products/${p.id}/skus`, "GET", undefined, s1)).items[0]
      .stock,
    5,
  );
  await call(
    `/seller/products/${q.id}/skus/${l}/stock`,
    "POST",
    { expectedStock: 0, newStock: 5, reason: "Restore test stock" },
    s2,
  );
  const created = await place(quote);
  const o = created.order;
  assert.equal(created.replayed, false);
  assert.equal(o.groups.length, 2);
  assert.equal(o.original_total, "21000.00");
  assert.equal(o.payments[0].status, "pending");
  assert.equal(o.payments[0].method, "paychangu");
  assert.equal(
    (await call("/buyer/cart", "GET", undefined, b)).items.length,
    0,
  );
  const replay = await place(
    { ...quote, lines: [...quote.lines].reverse() },
    b,
    200,
  );
  assert.equal(replay.order.id, o.id);
  assert.equal(replay.replayed, true);
  await place({ ...quote, fulfillment: "collection" }, b, 409);
  assert.equal(
    (await call(`/seller/products/${p.id}/skus`, "GET", undefined, s1)).items[0]
      .stock,
    3,
  );
  const g = o.groups.find((x) => x.seller_id === sellers[0].id),
    h = o.groups.find((x) => x.seller_id === sellers[1].id);
  assert.equal(
    (await call("/buyer/orders", "GET", undefined, b)).items.length,
    1,
  );
  assert.equal(
    (await call("/buyer/orders", "GET", undefined, other)).items.length,
    0,
  );
  await call(`/buyer/orders/${o.id}`, "GET", undefined, other, 404);
  await call(`/seller/orders/${h.id}`, "GET", undefined, s1, 404);
  assert.equal(
    (await call("/seller/orders", "GET", undefined, s1)).items.length,
    1,
  );
  assert.equal(
    (await call(`/seller/orders/${g.id}`, "GET", undefined, s1)).group.items
      .length,
    1,
  );
  await call(`/admin/orders/${h.id}`, "GET", undefined, at);
  await call(
    `/buyer/order-groups/${g.id}/cancel`,
    "POST",
    { reason: "Synthetic cancellation" },
    other,
    404,
  );
  const cancel = () =>
    call(
      `/buyer/order-groups/${g.id}/cancel`,
      "POST",
      { reason: "Synthetic cancellation" },
      b,
    );
  assert.equal((await cancel()).group.status, "cancelled");
  await cancel();
  assert.equal(
    (await call(`/seller/products/${p.id}/skus`, "GET", undefined, s1)).items[0]
      .stock,
    5,
  );
  let detail = (await call(`/buyer/orders/${o.id}`, "GET", undefined, b)).order;
  assert.equal(detail.active_total, "5000.00");
  assert.equal(detail.payments.filter((x) => x.status === "pending").length, 1);
  await call(
    `/seller/orders/${h.id}/cancel`,
    "POST",
    { reason: "Synthetic cancellation" },
    s2,
  );
  detail = (await call(`/buyer/orders/${o.id}`, "GET", undefined, b)).order;
  assert.equal(detail.status, "cancelled");
  assert.equal(Number(detail.active_total), 0);
  assert.equal(detail.payments.filter((x) => x.status === "pending").length, 0);
  assert.equal(
    (await call(`/seller/products/${q.id}/skus`, "GET", undefined, s2)).items[0]
      .stock,
    5,
  );
  for (const [i, s] of sellers.entries()) {
    await call(
      `/seller/products/${products[i].id}/archive`,
      "POST",
      {},
      s.token,
    );
    await call(
      `/admin/sellers/${s.id}/status`,
      "POST",
      { action: "suspend", reason: "Checkout test complete" },
      at,
    );
  }
  await call(`/admin/categories/${cat.id}`, "PATCH", { active: false }, at);
  console.log(
    "PASS: multi-vendor checkout, price/stock rollback, idempotency, order isolation and cancellation restocking. Synthetic orders remain cancelled.",
  );
} catch (e) {
  console.error("FAIL: checkout smoke test", e.message);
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
