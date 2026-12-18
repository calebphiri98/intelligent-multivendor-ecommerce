// Read-only browser acceptance: login/refresh/logout are the only permitted server mutations.
// External Playwright installation is supplied via OMNISHOP_PLAYWRIGHT_MODULE.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { promptAccounts } from "../src/release/prompt.js";
const LOCAL = "http://127.0.0.1:5173";
const HOSTED = "https://multivecommerce.vercel.app";
const workspaces = {
  buyer: [
    "/account",
    "/account/privacy",
    "/account/security",
    "/account/orders",
    "/wishlist",
    "/cart",
  ],
  seller: [
    "/seller",
    "/seller/products",
    "/seller/categories",
    "/seller/orders",
    "/seller/security",
  ],
  admin: [
    "/admin",
    "/admin/buyers",
    "/admin/categories",
    "/admin/products",
    "/admin/recommendations",
    "/admin/security",
  ],
};
const sizes = [1366, 768, 375, 320];
export async function verifyBrowserRelease({
  chromium,
  base = LOCAL,
  accounts,
  executablePath,
  launchArgs = [],
}) {
  assert.ok(
    [LOCAL, HOSTED, "http://127.0.0.1:5000"].includes(base),
    "Unsupported target",
  );
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: launchArgs,
  });
  const report = {
    pages: 0,
    viewportChecks: 0,
    roleChecks: 0,
    keyboardChecks: 0,
    recoveryChecks: 0,
    failures: [],
  };
  async function session(role, fn) {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.on("pageerror", () =>
      report.failures.push(role + ": uncaught browser exception"),
    );
    await context.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/v1/"))
        return ["GET", "HEAD"].includes(req.method())
          ? route.continue()
          : route.abort();
      const path = url.pathname.slice(7);
      // Suppress optional telemetry and personalized run creation. API/SQL tests cover these.
      if (path === "/buyer/interactions")
        return route.fulfill({
          json: { recorded: false, reason: "acceptance_test" },
        });
      if (path === "/buyer/recommendations")
        return route.fulfill({ json: { method: "recent", items: [] } });
      if (
        ["GET", "HEAD"].includes(req.method()) ||
        (req.method() === "POST" && path === "/admin/buyers/directory") ||
        (req.method() === "POST" &&
          /^\/auth\/browser\/(login|refresh|logout)$/.test(path))
      )
        return route.continue();
      report.failures.push(role + ": unexpected write blocked");
      return route.abort();
    });
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (url.origin !== base || !url.pathname.startsWith("/api/v1/")) return;
      if (
        response.status() >= 400 &&
        !(
          response.status() === 401 &&
          url.pathname.endsWith("/auth/browser/refresh")
        )
      ) {
        if (
          simulatedFailure &&
          response.status() === 503 &&
          url.pathname === "/api/v1/products"
        )
          return;
        report.failures.push(
          role +
            ": HTTP " +
            response.status() +
            " " +
            url.pathname.replace(/[a-f0-9-]{36}/gi, ":id"),
        );
      }
    });
    let simulatedFailure = false;
    const go = async (path, selector) => {
      await page.goto(base + "/#" + path, { waitUntil: "domcontentloaded" });
      await page.locator(selector).first().waitFor();
    };
    async function settle() {
      await page.waitForLoadState("networkidle", { timeout: 45000 });
      await page.evaluate(() => document.fonts.ready);
    }
    async function inspect(label) {
      await settle();
      assert.equal(
        await page.locator("main").count(),
        1,
        label + ": main landmark",
      );
      for (const width of sizes) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        const result = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - innerWidth,
          missingNames: [
            ...document.querySelectorAll(
              "main button, main input:not([type=hidden]), main select, main textarea",
            ),
          ]
            .filter((el) => {
              if (!el.getClientRects().length || el.disabled) return false;
              return !(
                el.getAttribute("aria-label")?.trim() ||
                el.getAttribute("aria-labelledby") ||
                el.getAttribute("title")?.trim() ||
                el.textContent?.trim() ||
                [...(el.labels || [])].some((l) => l.textContent.trim()) ||
                (el.type === "submit" && el.value)
              );
            })
            .map((el) => el.tagName + (el.type ? ":" + el.type : "")),
        }));
        if (result.overflow > 2)
          report.failures.push(
            label +
              ": horizontal overflow at " +
              width +
              "px (" +
              result.overflow +
              "px)",
          );
        if (result.missingNames.length && width === sizes[0])
          report.failures.push(
            label + ": unlabeled controls " + result.missingNames.join(", "),
          );
        report.viewportChecks++;
      }
      await page.setViewportSize({ width: 1366, height: 900 });
      report.pages++;
      console.log("PASS page and viewport scan:", label);
    }
    try {
      if (role === "guest") {
        await go("/", ".omni-hero");
        await page
          .getByRole("link", { name: "Sign in", exact: true })
          .first()
          .waitFor();
        await page.keyboard.press("Tab");
        // Explicit keyboard operation of the existing skip link.
        const skip = page.getByRole("link", { name: "Skip to content" });
        await skip.focus();
        await page.keyboard.press("Enter");
        assert.equal(
          await page.evaluate(() => document.activeElement.id),
          "main",
        );
        report.keyboardChecks++;
        await inspect("homepage");
        await go("/shop", ".omni-shop");
        await inspect("shop");
        await page.setViewportSize({ width: 375, height: 820 });
        const filters = page.getByRole("button", { name: "Show filters" });
        await filters.focus();
        await page.keyboard.press("Enter");
        assert.equal(
          await page
            .getByRole("button", { name: "Hide filters" })
            .getAttribute("aria-expanded"),
          "true",
        );
        await page.getByRole("button", { name: "Hide filters" }).click();
        report.keyboardChecks++;
        const link = page.locator('main a[href^="#/product/"]').first();
        await link.waitFor();
        const productPath = (await link.getAttribute("href")).slice(1);
        await go(productPath, ".detail");
        await inspect("product details");
        simulatedFailure = true;
        // Intercept catalogue requests only, never cause an actual production outage.
        const matcher = /\/api\/v1\/products\?/;
        const inject = (route) =>
          route.fulfill({
            status: 503,
            json: {
              error: {
                code: "TEST_UNAVAILABLE",
                message: "Temporary test outage",
              },
            },
          });
        await page.route(matcher, inject);
        await go("/shop", ".omni-shop");
        await page.getByText("Temporary test outage").first().waitFor();
        await page.unroute(matcher, inject);
        await page
          .locator(".omni-results")
          .getByRole("button", { name: "Try again" })
          .click();
        await page.locator(".omni-results .product").first().waitFor();
        simulatedFailure = false;
        report.recoveryChecks++;
        await go("/admin/recommendations", 'input[name="email"]');
        assert.equal(new URL(page.url()).hash, "#/login");
        await inspect("login");
        await go("/register/buyer", 'input[name="fullName"]');
        await inspect("buyer registration");
        await go("/register/seller", 'input[name="businessName"]');
        await inspect("seller registration");
        await go("/forgot-password", 'input[type="email"]');
        await inspect("password recovery");
        return;
      }
      await go("/login", 'input[name="email"]');
      await page
        .locator('input[name="email"]')
        .fill(accounts["RELEASE_" + role.toUpperCase() + "_EMAIL"]);
      await page
        .locator('input[name="password"]')
        .fill(accounts["RELEASE_" + role.toUpperCase() + "_PASSWORD"]);
      await page
        .locator("form.auth-form")
        .getByRole("button", { name: "Sign in" })
        .click();
      const home = workspaces[role][0];
      await page.waitForURL(base + "/#" + home);
      await page.locator(".buyer-sidebar").waitFor();
      await page.reload();
      await page.locator(".buyer-sidebar").waitFor();
      assert.equal(new URL(page.url()).hash, "#" + home);
      report.roleChecks++;
      for (const path of workspaces[role]) {
        await go(
          path,
          path === "/cart" || path === "/wishlist"
            ? "main h1"
            : ".buyer-content",
        );
        await inspect(role + " " + path);
        if (path === "/account/privacy")
          await page
            .getByRole("checkbox", { name: "Enable personalisation" })
            .waitFor();
      }
      const forbidden =
        role === "admin" ? "/seller/products" : "/admin/recommendations";
      await go(forbidden, ".buyer-sidebar");
      await page.waitForURL(base + "/#" + home);
      report.roleChecks++;
      await page.getByRole("button", { name: "Sign out" }).click();
      await page
        .getByRole("link", { name: "Sign in", exact: true })
        .first()
        .waitFor();
      await go(home, 'input[name="email"]');
      assert.equal(new URL(page.url()).hash, "#/login");
      report.roleChecks++;
    } finally {
      // Revoke the temporary session on assertion failure too, if the UI remains usable.
      try {
        const logout = page.getByRole("button", { name: "Sign out" });
        if (await logout.isVisible()) {
          await logout.click({ timeout: 5000 });
          await page
            .getByRole("link", { name: "Sign in", exact: true })
            .first()
            .waitFor({ timeout: 15000 });
        }
      } catch {
        report.failures.push(role + ": session cleanup could not be confirmed");
      }
      await context.close();
    }
  }
  try {
    for (const role of ["guest", "buyer", "seller", "admin"])
      await session(role, () => {});
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify(report, null, 2));
  assert.deepEqual(report.failures, [], "Browser acceptance findings");
  return report;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    assert.ok(
      args.length === 0 || (args.length === 1 && args[0] === "--hosted"),
      "Use --hosted or no argument",
    );
    const base = args.includes("--hosted") ? HOSTED : LOCAL;
    const module = process.env.OMNISHOP_PLAYWRIGHT_MODULE;
    assert.ok(
      module,
      "Set OMNISHOP_PLAYWRIGHT_MODULE to the installed Playwright index.mjs",
    );
    const { chromium } = await import(pathToFileURL(module).href);
    const accounts = await promptAccounts(base);
    await verifyBrowserRelease({ chromium, base, accounts });
    console.log("PASS: browser acceptance");
  } catch (error) {
    // Playwright exceptions may contain entered credentials or personal UI text. Do not print them.
    console.error(
      "FAIL: browser acceptance stopped.",
      error.name === "AssertionError"
        ? String(error.message).split("\n")[0]
        : error.name,
    );
    process.exitCode = 1;
  }
}
