import test from "node:test";
import assert from "node:assert/strict";
import { verifyFinalRelease } from "../scripts/verify-final-release.js";
function mock({ bad = false } = {}) {
  return async (url, options) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    assert.equal(new URL(url).origin, "https://multivecommerce.vercel.app");
    assert.ok(!path.includes("payments") && !path.includes("checkout"));
    let status = 200,
      data = {};
    if (path === "/health/live") {
      status = options.headers.Origin ? 403 : 200;
      data = { status: "ok" };
    } else if (path === "/health/ready") data = { status: "ready" };
    else if (path === "/auth/browser/refresh")
      status = options.headers["X-Marketplace-Session"] ? 401 : 403;
    else if (path === "/categories" || path === "/products")
      data = { items: [] };
    else status = 401;
    if (bad && path === "/admin/recommendation-metrics") status = 200;
    return new Response(JSON.stringify(data), {
      status,
      headers: {
        "cache-control": "no-store",
        "content-type": "application/json",
      },
    });
  };
}
test("hosted smoke test checks role boundaries, reports omitted credentials and makes no payments", async () => {
  const report = await verifyFinalRelease({
    hosted: true,
    fetcher: mock(),
    env: {},
    log: () => {},
  });
  assert.equal(report.roles, 0);
  assert.equal(report.skipped.length, 4);
  assert.equal(report.checks, 11);
});
test("unexpected private access fails deployment check", async () => {
  await assert.rejects(
    verifyFinalRelease({
      hosted: true,
      fetcher: mock({ bad: true }),
      env: {},
      log: () => {},
    }),
    /expected 401/,
  );
});
