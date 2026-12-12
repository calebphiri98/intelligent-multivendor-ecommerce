// Development only. Creates isolated test records and archives/suspends them on success.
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
  const email = process.env.MARKETPLACE_SMOKE_ADMIN_EMAIL,
    password = process.env.MARKETPLACE_SMOKE_ADMIN_PASSWORD;
  if (!email || !password)
    throw new Error("Admin credentials required via environment");
  const a = await call("/auth/login", "POST", { email, password });
  const at = a.accessToken;
  sessions.push(at);
  assert.ok(a.user.roles.includes("admin"));
  const suffix = randomUUID().slice(0, 8),
    pw = randomBytes(24).toString("hex");
  const seller = async (n) => {
    const x = await call(
      "/auth/register/seller",
      "POST",
      {
        email: `inventory-${suffix}-${n}@example.invalid`,
        password: pw,
        fullName: "Inventory test seller",
        businessName: `Inventory ${suffix}-${n}`,
        district: "Blantyre",
      },
      undefined,
      201,
    );
    sessions.push(x.accessToken);
    const id = (await call("/sellers/me", "GET", undefined, x.accessToken))
      .seller.id;
    await call(
      `/admin/sellers/${id}/status`,
      "POST",
      { action: "approve" },
      at,
    );
    return { id, token: x.accessToken };
  };
  const s = await seller(1),
    other = await seller(2);
  const cat = (
    await call(
      "/admin/categories",
      "POST",
      { name: `Inventory test ${suffix}`, slug: `inventory-test-${suffix}` },
      at,
      201,
    )
  ).category;
  const product = (
    await call(
      "/seller/products",
      "POST",
      {
        categoryId: cat.id,
        name: `Inventory widget ${suffix}`,
        skus: [
          {
            skuCode: "SMALL",
            options: { size: "S" },
            price: "12000.00",
            stock: 4,
          },
        ],
      },
      s.token,
      201,
    )
  ).product;
  const own = `/seller/products/${product.id}`,
    skus = own + "/skus",
    pub = `/products/${product.id}`,
    review = `/admin/products/${product.id}/status`,
    admin = `/admin/products/${product.id}/skus`,
    k = product.skus[0].id;
  const adjust = (v, expected = 200, token = s.token) =>
    call(`${skus}/${k}/stock`, "POST", v, token, expected);
  await call(skus, "GET", undefined, undefined, 401);
  await call(skus, "GET", undefined, other.token, 404);
  await call(admin, "GET", undefined, s.token, 403);
  assert.equal(
    (await call(admin, "GET", undefined, at)).summary.lowStockCount,
    1,
  );
  await call(own + "/submit", "POST", {}, s.token);
  await call(review, "POST", { action: "approve" }, at);
  await adjust({ expectedStock: 4, newStock: -1, reason: "Invalid" }, 400);
  await adjust(
    { expectedStock: 4, newStock: 8, reason: "Forbidden" },
    404,
    other.token,
  );
  const v1 = { expectedStock: 4, newStock: 9, reason: "Replenishment A" },
    v2 = { expectedStock: 4, newStock: 10, reason: "Replenishment B" };
  const concurrent = await Promise.all(
    [v1, v2].map(async (body) => {
      const r = await fetch(base + `${skus}/${k}/stock`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${s.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
      return r.status;
    }),
  );
  assert.deepEqual(concurrent.sort(), [200, 409]);
  const current = (await call(skus, "GET", undefined, s.token)).items[0].stock;
  assert.ok([9, 10].includes(current));
  await adjust({ expectedStock: 4, newStock: 12, reason: "Stale" }, 409);
  assert.equal(
    (await adjust({ expectedStock: current, newStock: 0, reason: "Stocktake" }))
      .sku.stock_status,
    "out_of_stock",
  );
  assert.equal((await call(pub)).product.id, product.id);
  assert.equal(
    (await call(skus, "GET", undefined, s.token)).summary.outOfStockCount,
    1,
  );
  const history = (
    await call(`${skus}/${k}/history?limit=20`, "GET", undefined, s.token)
  ).items;
  assert.equal(history[0].after_qty, 0);
  assert.equal(history[0].reason, "Stocktake");
  assert.equal(history.length, 3);
  assert.equal(
    (await call(`${admin}/${k}/history`, "GET", undefined, at)).items.length,
    3,
  );
  await call(`${skus}/${k}/history`, "GET", undefined, other.token, 404);
  await adjust({ expectedStock: 0, newStock: 6, reason: "Restock" });
  await call(`${skus}/${k}`, "PATCH", { active: false }, s.token, 409);
  const second = (
    await call(
      skus,
      "POST",
      {
        skuCode: "MEDIUM",
        options: { size: "M" },
        price: "14000.00",
        stock: 3,
      },
      s.token,
      201,
    )
  ).sku;
  await call(pub, "GET", undefined, undefined, 404);
  await call(
    skus,
    "POST",
    { skuCode: "MEDIUM", options: { size: "L" }, price: "14000", stock: 1 },
    s.token,
    409,
  );
  await call(
    `${skus}/${second.id}`,
    "PATCH",
    { price: "15000.00", salePrice: "13000.00" },
    s.token,
  );
  await call(`${skus}/${k}`, "PATCH", { active: false }, s.token);
  await call(`${skus}/${second.id}`, "PATCH", { active: false }, s.token, 409);
  await call(own + "/submit", "POST", {}, s.token);
  await call(review, "POST", { action: "approve" }, at);
  await call(pub);
  await call(
    `/admin/sellers/${s.id}/status`,
    "POST",
    { action: "suspend", reason: "Inventory smoke test" },
    at,
  );
  await adjust({ expectedStock: 6, newStock: 8, reason: "Blocked" }, 403);
  await call(
    `/admin/sellers/${s.id}/status`,
    "POST",
    { action: "reactivate" },
    at,
  );
  await call(own + "/archive", "POST", {}, s.token);
  await adjust({ expectedStock: 6, newStock: 8, reason: "Archived" }, 409);
  await call(`/admin/categories/${cat.id}`, "PATCH", { active: false }, at);
  for (const x of [s, other])
    await call(
      `/admin/sellers/${x.id}/status`,
      "POST",
      { action: "suspend", reason: "Inventory test complete" },
      at,
    );
  console.log(
    "PASS: SKU lifecycle, stock concurrency, history, ownership, availability and moderation. Synthetic records remain archived/inactive.",
  );
} catch (e) {
  console.error("FAIL: inventory smoke test", e.message);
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
