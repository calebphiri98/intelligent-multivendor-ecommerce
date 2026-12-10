// Development only. Creates synthetic sellers, categories and product. Archives test product and suspends sellers on success.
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
  const createSeller = async (n) => {
    const x = await call(
      "/auth/register/seller",
      "POST",
      {
        email: `catalogue-${suffix}-${n}@example.invalid`,
        password: pw,
        fullName: "Catalogue test seller",
        businessName: `Catalogue test ${suffix}-${n}`,
        district: "Blantyre",
      },
      undefined,
      201,
    );
    sessions.push(x.accessToken);
    return {
      token: x.accessToken,
      id: (await call("/sellers/me", "GET", undefined, x.accessToken)).seller
        .id,
    };
  };
  const s = await createSeller(1),
    s2 = await createSeller(2);
  const cat = (
    await call(
      "/admin/categories",
      "POST",
      { name: `Catalogue test ${suffix}`, slug: `catalogue-test-${suffix}` },
      at,
      201,
    )
  ).category;
  const child = (
    await call(
      "/admin/categories",
      "POST",
      {
        name: `Child test ${suffix}`,
        slug: `child-test-${suffix}`,
        parentId: cat.id,
      },
      at,
      201,
    )
  ).category;
  await call(
    `/admin/categories/${cat.id}`,
    "PATCH",
    { active: false },
    at,
    409,
  );
  await call(
    "/admin/categories",
    "POST",
    { name: "Forbidden", slug: "forbidden" },
    s.token,
    403,
  );
  const data = {
    categoryId: child.id,
    name: `Catalogue widget ${suffix}`,
    description: "Synthetic test item",
    brand: "Demo",
    attributes: { material: "cotton" },
    skus: [{ skuCode: "TEST-1", price: "12000.00", stock: 4 }],
  };
  await call("/seller/products", "POST", data, s.token, 403);
  for (const x of [s, s2])
    await call(
      `/admin/sellers/${x.id}/status`,
      "POST",
      { action: "approve" },
      at,
    );
  await call(
    "/seller/products",
    "POST",
    { ...data, skus: [{ skuCode: "BAD", price: "1", stock: -1 }] },
    s.token,
    400,
  );
  const p = (await call("/seller/products", "POST", data, s.token, 201))
    .product;
  const own = `/seller/products/${p.id}`,
    pub = `/products/${p.id}`,
    review = `/admin/products/${p.id}/status`;
  assert.equal(p.status, "draft");
  assert.equal(p.skus.length, 1);
  assert.equal(p.skus[0].stock, 4);
  await call(pub, "GET", undefined, undefined, 404);
  await call(own, "GET", undefined, s2.token, 404);
  await call(own, "PATCH", { name: "Unauthorized" }, s2.token, 404);
  await call(review, "POST", { action: "approve" }, s.token, 403);
  assert.equal(
    (await call(own + "/submit", "POST", {}, s.token)).product.status,
    "pending",
  );
  await call(pub, "GET", undefined, undefined, 404);
  await call(review, "POST", { action: "reject" }, at, 400);
  assert.equal(
    (
      await call(
        review,
        "POST",
        { action: "reject", reason: "Synthetic test" },
        at,
      )
    ).product.status,
    "rejected",
  );
  await call(
    own,
    "PATCH",
    { description: "Corrected synthetic item" },
    s.token,
  );
  await call(own + "/submit", "POST", {}, s.token);
  assert.equal(
    (await call(review, "POST", { action: "approve" }, at)).product.status,
    "published",
  );
  const visible = (await call(pub)).product;
  assert.equal(visible.id, p.id);
  for (const k of [
    "moderation_note",
    "reviewed_by",
    "reviewed_at",
    "search_document",
  ])
    assert.ok(!(k in visible));
  assert.ok(
    (
      await call(
        `/products?q=${suffix}&sellerId=${s.id}&available=true&minPrice=10000&sort=price_asc`,
      )
    ).items.some((x) => x.id === p.id),
  );
  await call(`/admin/categories/${child.id}`, "PATCH", { active: false }, at);
  await call(pub, "GET", undefined, undefined, 404);
  await call(`/admin/categories/${child.id}`, "PATCH", { active: true }, at);
  await call(pub);
  await call(own, "PATCH", { description: "Edited after approval" }, s.token);
  await call(pub, "GET", undefined, undefined, 404);
  await call(own + "/submit", "POST", {}, s.token);
  await call(review, "POST", { action: "approve" }, at);
  await call(
    `/admin/sellers/${s.id}/status`,
    "POST",
    { action: "suspend", reason: "Synthetic test" },
    at,
  );
  await call(pub, "GET", undefined, undefined, 404);
  await call(own, "PATCH", { name: "Blocked" }, s.token, 403);
  await call(
    `/admin/sellers/${s.id}/status`,
    "POST",
    { action: "reactivate" },
    at,
  );
  await call(pub);
  await call(own + "/archive", "POST", {}, s.token);
  await call(pub, "GET", undefined, undefined, 404);
  await call(`/admin/categories/${child.id}`, "PATCH", { active: false }, at);
  await call(`/admin/categories/${cat.id}`, "PATCH", { active: false }, at);
  for (const x of [s, s2])
    await call(
      `/admin/sellers/${x.id}/status`,
      "POST",
      { action: "suspend", reason: "Synthetic catalogue test finished" },
      at,
    );
  console.log(
    "PASS: catalogue creation, ownership, moderation, filters, category eligibility and seller suspension. Synthetic records remain archived/inactive.",
  );
} catch (e) {
  console.error("FAIL: catalogue smoke test", e.message);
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
