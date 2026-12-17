// Non-payment smoke checks: read-only catalogue/security; optional dedicated browser sessions are created then revoked.
import { promptAccounts } from "../src/release/prompt.js";
import { checkCatalogue } from "../src/release/catalogue-check.js";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
const LOCAL = "http://127.0.0.1:5000",
  HOSTED = "https://multivecommerce.vercel.app";
class CheckFailure extends Error {}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function verifyFinalRelease({
  hosted = false,
  strict = false,
  fetcher = fetch,
  env = process.env,
  log = console.log,
} = {}) {
  const base = hosted ? HOSTED : LOCAL,
    origin = hosted ? HOSTED : "http://localhost:5173";
  const report = {
    environment: hosted ? "hosted" : "local",
    checks: 0,
    roles: 0,
    skipped: [],
    httpTimings: [],
  };
  const check = (value, label) => {
    if (!value) throw new CheckFailure(label);
  };
  if (strict)
    for (const role of ["BUYER", "SELLER", "ADMIN"]) {
      check(
        env["RELEASE_" + role + "_EMAIL"] &&
          env["RELEASE_" + role + "_PASSWORD"],
        "Strict verification needs all three dedicated test accounts",
      );
    }
  async function call(
    path,
    { status = 200, method = "GET", body, headers = {}, timing = false } = {},
  ) {
    const start = performance.now();
    const r = await fetcher(base + "/api/v1" + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(90000),
      redirect: "error",
    });
    check(
      r.status === status,
      `${method} ${path}: expected ${status}, received ${r.status}`,
    );
    check(
      r.headers.get("cache-control")?.includes("no-store"),
      `${path}: missing no-store`,
    );
    report.checks++;
    if (timing)
      report.httpTimings.push({
        endpoint: path,
        ms: Math.round(performance.now() - start),
      });
    return r;
  }
  check(
    (await (await call("/health/live")).json()).status === "ok",
    "Liveness",
  );
  check(
    (await (await call("/health/ready")).json()).status === "ready",
    "Database readiness",
  );
  await call("/health/live", {
    status: 403,
    headers: { Origin: "https://untrusted.example.invalid" },
  });
  for (const path of [
    "/auth/me",
    "/admin/recommendation-metrics",
    "/buyer/recommendations",
    "/seller/products",
  ])
    await call(path, { status: 401 });
  const browserHeaders = { Origin: origin, "X-Marketplace-Session": "1" };
  await call("/auth/browser/refresh", {
    method: "POST",
    body: {},
    status: 403,
  });
  await call("/auth/browser/refresh", {
    method: "POST",
    body: {},
    headers: browserHeaders,
    status: 401,
  });
  const categories = await (await call("/categories", { timing: true })).json();
  check(Array.isArray(categories.items), "Category response");
  const catalog = await (
    await call("/products?sort=newest&limit=20&offset=0", { timing: true })
  ).json();
  check(Array.isArray(catalog.items), "Catalogue response");
  if (strict || catalog.hasMore !== undefined) {
    report.catalogue = await checkCatalogue(
      categories.items,
      catalog,
      async (offset) =>
        (await call("/products?sort=newest&limit=20&offset=" + offset)).json(),
      check,
    );
    if (strict)
      check(
        !report.catalogue.hasTestCategory &&
          report.catalogue.testProducts === 0,
        "Public sandbox listing or category still visible",
      );
  }
  if (strict) await call("/admin/recommendation-readiness", { status: 401 });
  for (const p of catalog.items.slice(0, 3)) {
    check(uuid.test(p.id), "Product identifier");
    const detail = await (
      await call(`/products/${p.id}`, { timing: true })
    ).json();
    check(detail.product?.id === p.id, "Product detail mismatch");
    const related = await (
      await call(`/products/${p.id}/similar`, { timing: true })
    ).json();
    check(
      related.method === "similar" &&
        Array.isArray(related.items) &&
        related.items.length <= 8,
      "Similar response",
    );
    check(
      new Set(related.items.map((x) => x.id)).size === related.items.length &&
        related.items.every(
          (x) =>
            uuid.test(x.id) && x.id !== p.id && Number(x.available_stock) > 0,
        ),
      "Invalid related items",
    );
    if (uuid.test(p.image_id || "")) {
      const r = await call(`/products/${p.id}/images/${p.image_id}`, {
        timing: true,
      });
      const bytes = Buffer.from(await r.arrayBuffer());
      check(
        r.headers.get("content-type")?.startsWith("image/webp") &&
          bytes.toString("ascii", 0, 4) === "RIFF" &&
          bytes.toString("ascii", 8, 12) === "WEBP",
        "Invalid public image",
      );
    }
  }
  if (!catalog.items.length)
    report.skipped.push(
      "product detail, similarity and image checks: empty catalogue",
    );
  const rolePaths = {
    buyer: ["/admin/recommendation-metrics", "/seller/products"],
    seller: ["/buyer/privacy", "/admin/recommendation-metrics"],
    admin: ["/buyer/privacy", "/buyer/recommendations"],
  };
  const cookieName = hosted ? "__Secure-omni_refresh" : "omni_refresh_dev";
  function cookie(r) {
    const header = r.headers.get("set-cookie") || "";
    const match = new RegExp(`${cookieName}=([a-f0-9]{64})`).exec(header);
    check(
      match &&
        /HttpOnly/i.test(header) &&
        /SameSite=Strict/i.test(header) &&
        /Path=\/api\/v1\/auth\/browser/i.test(header) &&
        (!hosted || /;\s*Secure(?:;|$)/i.test(header)),
      "Browser cookie attributes",
    );
    return `${cookieName}=${match[1]}`;
  }
  let verifiedBuyerId;
  for (const [role, denied] of Object.entries(rolePaths)) {
    const email = env[`RELEASE_${role.toUpperCase()}_EMAIL`],
      password = env[`RELEASE_${role.toUpperCase()}_PASSWORD`];
    if (!email && !password) {
      report.skipped.push(`${role} authenticated session checks`);
      continue;
    }
    check(email && password, `Incomplete ${role} test account`);
    let currentCookie, token, oldToken;
    try {
      const login = await call("/auth/browser/login", {
        method: "POST",
        body: { email, password },
        headers: browserHeaders,
      });
      currentCookie = cookie(login);
      const data = await login.json();
      token = data.accessToken;
      oldToken = token;
      check(
        /^[a-f0-9]{64}$/.test(token) &&
          !("refreshToken" in data) &&
          data.user?.roles?.length === 1 &&
          data.user.roles[0] === role,
        "Dedicated role session contract",
      );
      const refresh = await call("/auth/browser/refresh", {
        method: "POST",
        body: {},
        headers: { ...browserHeaders, Cookie: currentCookie },
      });
      const previous = currentCookie;
      const rotated = cookie(refresh);
      currentCookie = rotated;
      const newData = await refresh.json();
      check(
        rotated !== previous &&
          /^[a-f0-9]{64}$/.test(newData.accessToken) &&
          newData.accessToken !== oldToken &&
          newData.user?.roles?.length === 1 &&
          newData.user.roles[0] === role &&
          newData.user?.id === data.user.id &&
          !("refreshToken" in newData),
        "Session rotation",
      );
      token = newData.accessToken;
      const headers = { Authorization: `Bearer ${token}` };
      const me = await (await call("/auth/me", { headers })).json();
      check(
        me.user?.id === data.user.id &&
          me.user?.roles?.length === 1 &&
          me.user.roles[0] === role,
        "Unexpected session owner",
      );
      for (const path of denied) await call(path, { headers, status: 403 });
      if (role === "buyer") {
        verifiedBuyerId = data.user.id;
        await call("/buyer/privacy", { headers });
      }
      if (role === "admin")
        await call("/admin/recommendation-metrics", { headers });
      if (strict) {
        const lookup = await call("/admin/buyers/lookup", {
          headers,
          method: "POST",
          body: { email: role === "admin" ? env.RELEASE_BUYER_EMAIL : email },
          status: role === "admin" ? 200 : 403,
        });
        if (role === "admin") {
          const found = (await lookup.json()).buyer;
          check(
            found?.id === verifiedBuyerId &&
              found.status === "active" &&
              !("password_hash" in found),
            "Unexpected buyer lookup",
          );
        }
        const lists = {
          buyer: ["/buyer/cart", "/buyer/wishlist", "/buyer/orders"],
          seller: ["/seller/products", "/seller/orders"],
          admin: ["/admin/category-supervision", "/admin/orders"],
        };
        for (const path of lists[role])
          check(
            Array.isArray((await (await call(path, { headers })).json()).items),
            "Invalid workspace response at " + path,
          );
        if (role === "admin") {
          const progress = await (
            await call("/admin/recommendation-readiness", { headers })
          ).json();
          check(
            ["test", "live"].includes(progress.mode) &&
              typeof progress.ready === "boolean" &&
              [
                "buyersWithViews",
                "eligibleBuyers",
                "sharedProducts",
                "distinctPairs",
              ].every(
                (k) => Number.isSafeInteger(progress[k]) && progress[k] >= 0,
              ) &&
              !("events" in progress) &&
              !("users" in progress),
            "Invalid readiness response",
          );
          report.collaborativeDataReady = progress.ready;
        } else
          await call("/admin/recommendation-readiness", {
            headers,
            status: 403,
          });
      }
      report.roles++;
    } finally {
      if (currentCookie)
        await call("/auth/browser/logout", {
          method: "POST",
          body: {},
          headers: { ...browserHeaders, Cookie: currentCookie },
          status: 204,
        });
    }
    await call("/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
      status: 401,
    });
    await call("/auth/me", {
      headers: { Authorization: `Bearer ${oldToken}` },
      status: 401,
    });
  }
  if (strict)
    check(
      report.roles === 3 && !report.skipped.length,
      "Incomplete strict release check",
    );
  log(JSON.stringify(report, null, 2));
  return report;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    if (
      new Set(args).size !== args.length ||
      args.some((x) => !["--strict", "--hosted", "--prompt"].includes(x))
    )
      throw new Error(
        "Usage: node scripts/verify-final-release.js [--hosted] [--strict] [--prompt]",
      );
    const hosted = args.includes("--hosted"),
      prompt = args.includes("--prompt");
    const accounts = prompt
      ? await promptAccounts(hosted ? HOSTED : LOCAL)
      : process.env;
    await verifyFinalRelease({
      hosted,
      strict: prompt || args.includes("--strict"),
      env: accounts,
    });
  } catch (e) {
    console.error(
      "FAIL: final release check:",
      e instanceof CheckFailure
        ? e.message
        : "Connection, arguments or response validation failed",
    );
    process.exitCode = 1;
  }
}
