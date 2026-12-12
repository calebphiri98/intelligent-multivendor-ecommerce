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
        email: `shopping-${role}-${suffix}-${n}@example.invalid`,
        password: pw,
        fullName: `Shopping test ${role}`,
        ...(role === "seller"
          ? { businessName: `Shopping ${suffix}-${n}`, district: "Blantyre" }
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
      "/admin/categories",
      "POST",
      { name: `Shopping test ${suffix}`, slug: `shopping-test-${suffix}` },
      at,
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
          name: `Shopping test item ${suffix}-${i}`,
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
    l = q.skus[0].id,
    cart = "/buyer/cart",
    wish = "/buyer/wishlist",
    priv = "/buyer/privacy";
  const set = (id, quantity, token = b, expected = 200) =>
    call(`${cart}/items/${id}`, "PUT", { quantity }, token, expected);
  const add = (id, token = b, expected = 200) =>
    call(`${wish}/items/${id}`, "PUT", undefined, token, expected);
  const del = (base, id, token = b) =>
    call(`${base}/items/${id}`, "DELETE", undefined, token);
  const privacy = () => call(priv, "GET", undefined, b);
  const consent = (enabled) =>
    call(priv, "PUT", { personalizationEnabled: enabled }, b);
  await call(cart, "GET", undefined, undefined, 401);
  await call(cart, "GET", undefined, s1, 403);
  await call(priv, "GET", undefined, at, 403);
  assert.equal((await privacy()).personalizationEnabled, false);
  assert.equal((await privacy()).interactionCount, 0);
  assert.equal((await set(k, 2)).availableSubtotal, "16000.00");
  await add(p.id);
  assert.equal((await privacy()).interactionCount, 0);
  assert.equal((await call(cart, "GET", undefined, other)).items.length, 0);
  assert.equal((await call(wish, "GET", undefined, other)).items.length, 0);
  await call(
    `${cart}/items/${k}`,
    "PUT",
    { quantity: 1, buyerId: "other" },
    b,
    400,
  );
  await set(k, 0, b, 400);
  await set(k, 6, b, 409);
  await consent(true);
  assert.equal((await set(k, 3)).availableSubtotal, "24000.00");
  await set(k, 3);
  assert.equal((await privacy()).interactionCount, 1);
  const both = await set(l, 2);
  assert.equal(both.items.length, 2);
  assert.equal(both.availableSubtotal, "34000.00");
  assert.equal(both.checkoutReady, true);
  assert.equal(new Set(both.items.map((x) => x.seller_id)).size, 2);
  await add(q.id);
  await add(q.id);
  assert.equal((await privacy()).interactionCount, 3);
  await del(wish, p.id);
  await del(wish, p.id);
  assert.equal((await privacy()).interactionCount, 4);
  await call(
    `/seller/products/${p.id}/skus/${k}/stock`,
    "POST",
    { expectedStock: 5, newStock: 1, reason: "Shopping smoke stock change" },
    s1,
  );
  let current = await call(cart, "GET", undefined, b);
  assert.equal(
    current.items.find((x) => x.sku_id === k).state,
    "insufficient_stock",
  );
  assert.equal(current.availableSubtotal, "10000.00");
  assert.equal(current.checkoutReady, false);
  await call(
    `/admin/sellers/${sellers[0].id}/status`,
    "POST",
    { action: "suspend", reason: "Shopping smoke visibility" },
    at,
  );
  current = await call(cart, "GET", undefined, b);
  assert.equal(current.items.find((x) => x.sku_id === k).state, "unavailable");
  assert.equal(current.items.find((x) => x.sku_id === k).name, null);
  await set(k, 1, b, 404);
  await add(p.id, b, 404);
  await del(cart, k);
  assert.equal((await privacy()).interactionCount, 5);
  await consent(false);
  assert.equal((await privacy()).interactionCount, 0);
  assert.equal((await call(cart, "GET", undefined, b)).items.length, 1);
  assert.equal((await call(wish, "GET", undefined, b)).items.length, 1);
  await del(cart, l);
  await del(wish, q.id);
  assert.equal((await privacy()).interactionCount, 0);
  assert.equal((await call(cart, "GET", undefined, b)).checkoutReady, false);
  assert.equal(
    (await call(`/seller/products/${q.id}/skus`, "GET", undefined, s2)).items[0]
      .stock,
    5,
  );
  await call(
    `/admin/sellers/${sellers[0].id}/status`,
    "POST",
    { action: "reactivate" },
    at,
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
      { action: "suspend", reason: "Shopping test complete" },
      at,
    );
  }
  await call(`/admin/categories/${cat.id}`, "PATCH", { active: false }, at);
  console.log(
    "PASS: multi-vendor cart, wishlist, prices, stock, isolation, consent and interaction purge. Synthetic records remain archived/inactive.",
  );
} catch (e) {
  console.error("FAIL: shopping smoke test", e.message);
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
