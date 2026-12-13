// Loopback development smoke test; no checkout, payment, feedback or catalogue writes.
// Authenticated checks create and revoke ordinary login sessions only.
import { pathToFileURL } from "node:url";
const base = "http://127.0.0.1:5000/api/v1";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
class CheckFailure extends Error {}
function requireCheck(ok, label) {
  if (!ok) throw new CheckFailure(label);
}
export async function verifyReleaseAPI({
  request = fetch,
  env = process.env,
  log = console.log,
} = {}) {
  requireCheck(
    env.NODE_ENV === "development" &&
      env.PAYCHANGU_MODE === "test" &&
      env.PAYCHANGU_ENABLE_LIVE !== "YES",
    "Development/test configuration required",
  );
  const report = { checks: 0, images: 0, roles: 0 };
  async function call(
    path,
    { status = 200, method = "GET", body, token, origin, image = false } = {},
  ) {
    const response = await request(base + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(25000),
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(origin ? { Origin: origin } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    requireCheck(
      response.status === status,
      `${method} ${path}: expected ${status}, got ${response.status}`,
    );
    requireCheck(
      response.headers.get("cache-control")?.includes("no-store"),
      `${method} ${path}: missing no-store`,
    );
    requireCheck(
      uuid.test(response.headers.get("x-request-id") ?? ""),
      `${method} ${path}: missing request ID`,
    );
    report.checks++;
    if (status === 204) return null;
    if (image) {
      requireCheck(
        response.headers.get("content-type")?.startsWith("image/webp"),
        "Expected WebP image",
      );
      const data = Buffer.from(await response.arrayBuffer());
      requireCheck(
        data.length >= 12 &&
          data.length <= 5 * 1024 * 1024 &&
          data.toString("ascii", 0, 4) === "RIFF" &&
          data.toString("ascii", 8, 12) === "WEBP",
        "Invalid image response",
      );
      return null;
    }
    requireCheck(
      response.headers.get("content-type")?.includes("application/json"),
      "Expected JSON response",
    );
    return response.json();
  }
  requireCheck((await call("/health/live")).status === "ok", "Liveness failed");
  requireCheck(
    (await call("/health/ready")).status === "ready",
    "Readiness failed",
  );
  await call("/health/live", {
    origin: "https://untrusted.example.invalid",
    status: 403,
  });
  await call("/release-unknown-route", { status: 404 });
  const cats = await call("/categories");
  requireCheck(Array.isArray(cats.items), "Categories missing");
  const catalogue = await call("/products?sort=newest&limit=20&offset=0");
  requireCheck(
    Array.isArray(catalogue.items) && catalogue.items.length > 0,
    "Publish at least one development product",
  );
  const known = new Set();
  for (const p of catalogue.items) {
    requireCheck(
      uuid.test(p.id) && !known.has(p.id),
      "Invalid/duplicate catalogue ID",
    );
    known.add(p.id);
  }
  const samples = catalogue.items.slice(0, 3);
  for (const p of samples) {
    const detail = await call(`/products/${p.id}`);
    requireCheck(detail.product?.id === p.id, "Product detail mismatch");
    const similar = await call(`/products/${p.id}/similar`);
    requireCheck(
      similar.method === "similar" &&
        Array.isArray(similar.items) &&
        similar.items.length <= 8,
      "Invalid similarity response",
    );
    const seen = new Set();
    for (const item of similar.items) {
      requireCheck(
        uuid.test(item.id) &&
          item.id !== p.id &&
          !seen.has(item.id) &&
          Number(item.available_stock) > 0,
        "Invalid similar-product candidate",
      );
      seen.add(item.id);
    }
  }
  const images = catalogue.items
    .filter((p) => uuid.test(p.image_id ?? ""))
    .slice(0, 3);
  requireCheck(images.length > 0, "No published cover images to verify");
  for (const p of images) {
    await call(`/products/${p.id}/images/${p.image_id}`, { image: true });
    report.images++;
  }
  for (const path of [
    "/auth/me",
    "/buyer/privacy",
    "/buyer/recommendations",
    "/admin/recommendation-metrics",
    "/seller/products",
    "/admin/reports/summary",
  ])
    await call(path, { status: 401 });
  await call("/buyer/interactions", { method: "POST", body: {}, status: 401 });
  log(
    "PASS: Public catalogue, Cloudinary delivery, similarity and unauthenticated access checks",
  );
  const roleChecks = {
    buyer: {
      own: "/buyer/privacy",
      denied: ["/admin/recommendation-metrics", "/seller/products"],
    },
    seller: {
      own: null,
      denied: ["/buyer/privacy", "/admin/recommendation-metrics"],
    },
    admin: {
      own: "/admin/recommendation-metrics",
      denied: ["/buyer/privacy", "/buyer/recommendations"],
    },
  };
  for (const [role, paths] of Object.entries(roleChecks)) {
    const prefix = `RELEASE_${role.toUpperCase()}`;
    const email = env[`${prefix}_EMAIL`],
      password = env[`${prefix}_PASSWORD`];
    if (!email && !password) {
      log(`SKIP: ${role} role test (no test account supplied)`);
      continue;
    }
    requireCheck(email && password, `Incomplete ${role} test account`);
    const login = await call("/auth/login", {
      method: "POST",
      body: { email, password },
    });
    const token = login.accessToken;
    requireCheck(
      typeof token === "string" && /^[a-f0-9]{64}$/i.test(token),
      "Invalid login session",
    );
    try {
      requireCheck(
        login.user?.roles?.length === 1 && login.user.roles[0] === role,
        `Expected dedicated ${role} account`,
      );
      const me = await call("/auth/me", { token });
      requireCheck(me.user?.roles?.includes(role), "Session role mismatch");
      if (paths.own) {
        const own = await call(paths.own, { token });
        if (role === "admin")
          requireCheck(
            own.mode === "test" && Array.isArray(own.items),
            "Invalid AI metrics response",
          );
        if (role === "buyer")
          requireCheck(
            typeof own.personalizationEnabled === "boolean",
            "Invalid privacy response",
          );
      }
      for (const path of paths.denied) await call(path, { token, status: 403 });
      report.roles++;
      log(`PASS: ${role} role isolation`);
    } finally {
      await call("/auth/logout", { method: "POST", token, status: 204 });
    }
    await call("/auth/me", { token, status: 401 });
  }
  return report;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const report = await verifyReleaseAPI();
    console.log(JSON.stringify(report, null, 2));
    console.log("PASS: Development API checks completed.");
    if (report.roles !== 3)
      console.log("NOTICE: Authenticated role coverage incomplete.");
  } catch (e) {
    console.error(
      "FAIL: Release API check:",
      e instanceof CheckFailure
        ? e.message
        : "Connection or response parsing failed",
    );
    process.exitCode = 1;
  }
}
