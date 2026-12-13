// Operator-controlled recovery only. Never initiate, cancel or refund a payment.
import { pathToFileURL } from "node:url";
const base = "http://127.0.0.1:5000/api/v1";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function reconcilePayments({
  request = fetch,
  env = process.env,
  apply = false,
  log = console.log,
} = {}) {
  if (
    env.NODE_ENV !== "development" ||
    env.PAYCHANGU_MODE !== "test" ||
    env.PAYCHANGU_ENABLE_LIVE === "YES"
  )
    throw new Error("Local sandbox required");
  if (!env.RECONCILE_ADMIN_EMAIL || !env.RECONCILE_ADMIN_PASSWORD)
    throw new Error("Administrator credentials required");
  let token;
  async function call(path, method = "GET", body) {
    const r = await request(base + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) throw new Error(`API returned HTTP ${r.status}`);
    return r.status === 204 ? null : r.json();
  }
  const login = await call("/auth/login", "POST", {
    email: env.RECONCILE_ADMIN_EMAIL,
    password: env.RECONCILE_ADMIN_PASSWORD,
  });
  if (!/^[a-f0-9]{64}$/i.test(login.accessToken ?? ""))
    throw new Error("Invalid session");
  token = login.accessToken;
  try {
    if (login.user?.roles?.length !== 1 || login.user.roles[0] !== "admin")
      throw new Error("Dedicated administrator required");
    const after = env.RECONCILE_AFTER;
    if (after && !uuid.test(after)) throw new Error("Invalid cursor");
    const queue = await call(
      "/admin/payments/reconciliation?limit=10" +
        (after ? "&after=" + after : ""),
    );
    if (
      queue.mode !== "test" ||
      !Array.isArray(queue.items) ||
      queue.items.length > 10 ||
      queue.items.some(
        (x) =>
          !uuid.test(x.id) ||
          !uuid.test(x.orderId) ||
          x.mode !== "test" ||
          x.status !== "pending",
      ) ||
      new Set(queue.items.map((x) => x.id)).size !== queue.items.length ||
      (queue.nextCursor !== null &&
        (!uuid.test(queue.nextCursor) ||
          queue.nextCursor !== queue.items.at(-1)?.id))
    )
      throw new Error("Invalid sandbox queue");
    const summary = {
      mode: "test",
      apply,
      listed: queue.items.length,
      paid: 0,
      pending: 0,
      errors: 0,
      nextCursor: queue.nextCursor,
    };
    for (const item of queue.items) {
      if (!apply) {
        log(
          JSON.stringify({
            orderId: item.orderId,
            amount: item.amount,
            currency: item.currency,
            hasCheckoutLink: item.hasCheckoutLink,
          }),
        );
        continue;
      }
      try {
        const { payment: p } = await call(
          `/admin/orders/${item.orderId}/payment/verify`,
          "POST",
          {},
        );
        if (
          p.mode !== "test" ||
          p.orderId !== item.orderId ||
          p.id !== item.id ||
          !["paid", "pending"].includes(p.status)
        )
          throw new Error("Unexpected payment result");
        summary[p.status]++;
      } catch {
        summary.errors++;
      }
    }
    log(JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    await call("/auth/logout", "POST");
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length && args[0] !== "--apply"))
      throw new Error("Only --apply is supported");
    const r = await reconcilePayments({ apply: args[0] === "--apply" });
    if (r.errors) process.exitCode = 1;
  } catch {
    console.error(
      "FAIL: Reconciliation stopped. Check sandbox API, admin credentials and payment configuration. No new charges initiated.",
    );
    process.exitCode = 1;
  }
}
