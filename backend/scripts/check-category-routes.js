// Read-only in effect: POST without credentials must be rejected before service execution.
const checks = [
  ["Express", "http://127.0.0.1:5000"],
  ["Vite proxy", "http://127.0.0.1:5173"],
];
let failed = false;
for (const [label, base] of checks) {
  for (const [method, path] of [
    ["POST", "/api/v1/seller/categories"],
    ["GET", "/api/v1/admin/category-supervision"],
  ]) {
    try {
      const r = await fetch(base + path, {
        method,
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(method === "POST" ? { body: "{}" } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      const data = await r.json().catch(() => null);
      if (r.status !== 401 || data?.error?.code !== "UNAUTHENTICATED")
        throw new Error(
          `expected 401 UNAUTHENTICATED; got ${r.status} ${data?.error?.code || ""}`,
        );
      console.log(`PASS: ${label} ${method} ${path} -> 401 (route protected)`);
    } catch (e) {
      failed = true;
      console.error(`FAIL: ${label} ${method} ${path}: ${e.message}`);
    }
  }
}
if (failed) process.exitCode = 1;
