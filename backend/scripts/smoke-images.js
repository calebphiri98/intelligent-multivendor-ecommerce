// Development only. Creates synthetic accounts, category and product; removes images and archives the product on success.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import sharp from "sharp";
const base = "http://127.0.0.1:5000/api/v1",
  sessions = [];
async function call(
  path,
  {
    method = "GET",
    body,
    token,
    expected = 200,
    raw = false,
    type = "image/png",
  } = {},
) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined
        ? { "Content-Type": raw ? type : "application/json" }
        : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: raw ? body : JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(
    r.status,
    expected,
    `${method} ${path}: expected ${expected}, got ${r.status}`,
  );
  if (r.status === 204) return null;
  if (r.headers.get("content-type")?.startsWith("image/"))
    return Buffer.from(await r.arrayBuffer());
  return r.json();
}
const post = (p, body, token, expected = 200) =>
  call(p, { method: "POST", body, token, expected });
try {
  const email = process.env.MARKETPLACE_SMOKE_ADMIN_EMAIL,
    password = process.env.MARKETPLACE_SMOKE_ADMIN_PASSWORD;
  if (!email || !password)
    throw Error("Admin credentials required via environment");
  const a = await post("/auth/login", { email, password }),
    at = a.accessToken;
  sessions.push(at);
  assert.ok(a.user.roles.includes("admin"));
  const suffix = randomUUID().slice(0, 8),
    pw = randomBytes(24).toString("hex");
  async function seller(n) {
    const s = await post(
      "/auth/register/seller",
      {
        email: `image-${suffix}-${n}@example.invalid`,
        password: pw,
        fullName: "Image test seller",
        businessName: `Image test ${suffix}-${n}`,
        district: "Blantyre",
      },
      undefined,
      201,
    );
    sessions.push(s.accessToken);
    const sid = (await call("/sellers/me", { token: s.accessToken })).seller.id;
    await post(`/admin/sellers/${sid}/status`, { action: "approve" }, at);
    return { token: s.accessToken, id: sid };
  }
  const s = await seller(1),
    other = await seller(2);
  const c = (
    await post(
      "/admin/categories",
      { name: `Image test ${suffix}`, slug: `image-test-${suffix}` },
      at,
      201,
    )
  ).category;
  const p = (
    await post(
      "/seller/products",
      {
        categoryId: c.id,
        name: `Image sample ${suffix}`,
        description: "Synthetic image test",
        skus: [{ skuCode: "IMG-1", price: "1000", stock: 2 }],
      },
      s.token,
      201,
    )
  ).product;
  const own = `/seller/products/${p.id}`,
    priv = own + "/images",
    pub = `/products/${p.id}/images`,
    adm = `/admin/products/${p.id}`,
    review = adm + "/status";
  const png = await sharp({
    create: { width: 24, height: 32, channels: 3, background: "#337799" },
  })
    .png()
    .toBuffer();
  const upload = (token, expected = 201, body = png, type = "image/png") =>
    call(priv, { method: "POST", body, token, expected, raw: true, type });
  await upload(undefined, 401);
  await upload(other.token, 404);
  await upload(s.token, 415, png, "image/gif");
  await upload(s.token, 400, Buffer.from("invalid"));
  const i = (await upload(s.token)).image,
    j = (await upload(s.token)).image;
  await call(`${pub}/${i.id}`, { expected: 404 });
  await call(`${priv}/${i.id}`, { token: other.token, expected: 404 });
  assert.equal(
    (await sharp(await call(`${priv}/${i.id}`, { token: s.token })).metadata())
      .format,
    "webp",
  );
  assert.equal(
    (await sharp(await call(`${adm}/images/${i.id}`, { token: at })).metadata())
      .format,
    "webp",
  );
  await call(`${priv}/${i.id}`, {
    method: "PATCH",
    body: { altText: "Synthetic product" },
    token: s.token,
  });
  const order = await call(priv + "/order", {
    method: "PUT",
    body: { ids: [j.id, i.id] },
    token: s.token,
  });
  assert.deepEqual(
    order.items.map((x) => x.id),
    [j.id, i.id],
  );
  await call(priv + "/order", {
    method: "PUT",
    body: { ids: [j.id] },
    token: s.token,
    expected: 400,
  });
  await post(own + "/submit", {}, s.token);
  await post(review, { action: "approve" }, at);
  assert.equal(
    (await sharp(await call(`${pub}/${j.id}`)).metadata()).format,
    "webp",
  );
  const list = await call(`/products?sellerId=${s.id}`);
  assert.equal(list.items.find((x) => x.id === p.id).image_id, j.id);
  await call(`${priv}/${j.id}`, {
    method: "PATCH",
    body: { altText: "Edited after review" },
    token: s.token,
  });
  await call(`${pub}/${j.id}`, { expected: 404 });
  await post(own + "/submit", {}, s.token);
  await post(review, { action: "approve" }, at);
  await call(`${pub}/${j.id}`);
  await post(
    `/admin/sellers/${s.id}/status`,
    { action: "suspend", reason: "Synthetic image test" },
    at,
  );
  await call(`${pub}/${j.id}`, { expected: 404 });
  await upload(s.token, 403);
  await post(`/admin/sellers/${s.id}/status`, { action: "reactivate" }, at);
  for (const image of [i, j]) {
    const result = await call(`${priv}/${image.id}`, {
      method: "DELETE",
      token: s.token,
    });
    assert.equal(result.cleanupPending, false);
    await call(`${priv}/${image.id}`, { token: s.token, expected: 404 });
  }
  await post(own + "/archive", {}, s.token);
  await call(`/admin/categories/${c.id}`, {
    method: "PATCH",
    body: { active: false },
    token: at,
  });
  for (const x of [s, other])
    await post(
      `/admin/sellers/${x.id}/status`,
      { action: "suspend", reason: "Synthetic image test finished" },
      at,
    );
  console.log(
    "PASS: image upload, decoding, ownership, private preview, ordering, moderation, visibility and deletion. Synthetic records remain archived/inactive.",
  );
} catch (e) {
  console.error("FAIL: image smoke test", e.message);
  process.exitCode = 1;
} finally {
  for (const token of sessions) {
    try {
      await post("/auth/logout", undefined, token, 204);
    } catch {
      console.error("Session cleanup failed; token expires automatically.");
      process.exitCode = 1;
    }
  }
}
