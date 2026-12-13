import assert from "node:assert/strict";
const base = "http://127.0.0.1:5000";
async function call(path, status, type) {
  const response = await fetch(base + path, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(
    response.status,
    status,
    `${path}: expected ${status}, received ${response.status}`,
  );
  assert.ok(
    response.headers.get("content-type")?.includes(type),
    `${path}: wrong content type`,
  );
  assert.ok(
    response.headers.get("cache-control")?.includes("no-store"),
    `${path}: no-store missing`,
  );
  return response;
}
try {
  const page = await call("/", 200, "text/html");
  assert.match(
    page.headers.get("content-security-policy") ?? "",
    /img-src 'self' data: blob:/,
  );
  const html = await page.text();
  const assets = [
    ...new Set(
      Array.from(
        html.matchAll(
          /(?:src|href)=["'](\/assets\/[A-Za-z0-9_.-]+\.(?:js|css))["']/g,
        ),
        (m) => m[1],
      ),
    ),
  ];
  assert.ok(
    assets.some((a) => a.endsWith(".js")),
    "Missing compiled JavaScript",
  );
  assert.ok(
    assets.some((a) => a.endsWith(".css")),
    "Missing compiled CSS",
  );
  for (const asset of assets) {
    const response = await call(
      asset,
      200,
      asset.endsWith(".css") ? "text/css" : "javascript",
    );
    assert.ok(
      (await response.arrayBuffer()).byteLength > 0,
      "Empty compiled asset",
    );
  }
  const ready = await call("/api/v1/health/ready", 200, "application/json");
  assert.equal((await ready.json()).status, "ready");
  for (const path of [
    "/api/v1/rehearsal-unknown",
    "/.env",
    "/assets/absent-release-test.js",
    "/assets/secret.js.map",
  ]) {
    const response = await call(path, 404, "application/json");
    assert.equal((await response.json()).error.code, "NOT_FOUND");
  }
  console.log(
    `PASS: Compiled storefront, ${assets.length} assets, database readiness and private-file/API 404 guards.`,
  );
} catch (error) {
  console.error(
    "FAIL: Local rehearsal:",
    error instanceof assert.AssertionError
      ? error.message
      : "Connection or response verification failed.",
  );
  process.exitCode = 1;
}
