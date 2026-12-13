import { AuthError, bad, only } from "../auth/security.js";
import { id } from "../catalogue/service.js";
import { orderError } from "../orders/service.js";
import { createProvider, validSignature } from "./provider.js";
export function createPaymentService(
  pool,
  config,
  provider = config && createProvider(config),
) {
  async function run(sql, args) {
    try {
      const {
        rows: [r],
      } = await pool.query(sql, args);
      return r.result;
    } catch (e) {
      throw orderError(e);
    }
  }
  const enabled = () => {
    if (!config)
      throw new AuthError(
        503,
        "PAYMENT_DISABLED",
        "PayChangu is not configured",
      );
  };
  const binding = (p) => {
    if (p.merchantTag !== config.merchant || p.mode !== config.mode)
      throw new AuthError(
        409,
        "MERCHANT_CHANGED",
        "Payment belongs to a different merchant or mode; contact support",
      );
  };
  const publicPayment = (p) => ({
    id: p.id,
    orderId: p.orderId,
    amount: p.amount,
    currency: p.currency,
    status: p.status,
    txRef: p.txRef,
    mode: p.mode,
    checkoutUrl: p.status === "pending" ? p.checkoutUrl : null,
  });
  async function read(a, role, order) {
    return run("SELECT marketplace.paychangu_read($1,$2,$3,NULL) AS result", [
      a.user.id,
      role,
      id(order),
    ]);
  }
  const inFlight = new Map();
  async function reconcile(p) {
    binding(p);
    if (p.status === "paid") return publicPayment(p);
    if (p.status !== "pending")
      throw new AuthError(
        409,
        "PAYMENT_RECONCILIATION_REQUIRED",
        "Payment requires support review",
      );
    if (inFlight.has(p.txRef)) return inFlight.get(p.txRef);
    if (inFlight.size >= 8)
      throw new AuthError(
        503,
        "PAYMENT_BUSY",
        "Payment verification busy; retry later",
      );
    const work = reconcileOnce(p);
    inFlight.set(p.txRef, work);
    try {
      return await work;
    } finally {
      inFlight.delete(p.txRef);
    }
  }
  async function reconcileOnce(p) {
    binding(p);
    if (p.status === "paid") return publicPayment(p);
    if (await provider.verify(p)) {
      p = await run(
        "SELECT marketplace.paychangu_confirm($1,$2,$3,$4,$5) AS result",
        [p.txRef, config.merchant, config.mode, p.amount, p.currency],
      );
    }
    return publicPayment(p);
  }
  return {
    async reconciliationQueue(a, query) {
      enabled();
      if (!a?.user?.roles?.includes("admin"))
        throw new AuthError(403, "FORBIDDEN", "Administrator required");
      only(query, ["limit", "after"]);
      const raw = query.limit ?? "10";
      if (typeof raw !== "string" || !/^(?:[1-9]|1[0-9]|20)$/.test(raw))
        throw bad("Invalid queue limit");
      const limit = Number(raw),
        after = query.after === undefined ? null : id(query.after);
      const rows = await run(
        "SELECT marketplace.paychangu_reconciliation_queue($1,$2,$3,$4,$5) AS result",
        [a.user.id, config.merchant, config.mode, after, limit],
      );
      const items = rows.slice(0, limit);
      return {
        mode: config.mode,
        items,
        nextCursor: rows.length > limit ? items.at(-1).id : null,
      };
    },
    async initiate(a, order, b) {
      enabled();
      only(b, []);
      const p = await run(
        "SELECT marketplace.paychangu_prepare($1,$2,$3,$4) AS result",
        [a.user.id, id(order), config.merchant, config.mode],
      );
      binding(p);
      if (p.status === "paid" || p.checkoutUrl) return publicPayment(p);
      if (!p.fresh)
        throw new AuthError(
          409,
          "PAYMENT_RECONCILIATION_REQUIRED",
          "Payment session may already exist; verify its status or contact support",
        );
      const url = await provider.initiate(p);
      return publicPayment(
        await run(
          "SELECT marketplace.paychangu_save_link($1,$2,$3,$4) AS result",
          [p.txRef, config.merchant, config.mode, url],
        ),
      );
    },
    async status(a, role, order) {
      enabled();
      const p = await read(a, role, order);
      binding(p);
      return publicPayment(p);
    },
    async verify(a, role, order, b) {
      enabled();
      only(b, []);
      return reconcile(await read(a, role, order));
    },
    async webhook(raw, signature) {
      enabled();
      if (!validSignature(raw, signature, config.webhookSecret))
        throw new AuthError(
          401,
          "INVALID_SIGNATURE",
          "Invalid webhook signature",
        );
      let data;
      try {
        data = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new AuthError(400, "INVALID_INPUT", "Invalid webhook");
      }
      if (!data || typeof data !== "object" || Array.isArray(data))
        throw bad("Invalid webhook");
      if (
        data.tx_ref != null &&
        data.data?.tx_ref != null &&
        data.tx_ref !== data.data.tx_ref
      )
        throw bad("Conflicting payment references");
      const ref = data.tx_ref ?? data.data?.tx_ref;
      if (
        typeof ref !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          ref,
        )
      )
        return;
      const p = await run(
        "SELECT marketplace.paychangu_read(NULL,'webhook',NULL,$1) AS result",
        [ref],
      );
      if (p) await reconcile(p);
    },
  };
}
