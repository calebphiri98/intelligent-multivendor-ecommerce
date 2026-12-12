import { AuthError, only } from "../auth/security.js";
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
  async function reconcile(p) {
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
      const ref = data?.tx_ref ?? data?.data?.tx_ref;
      if (typeof ref !== "string" || !/^[0-9a-f-]{36}$/i.test(ref)) return;
      const p = await run(
        "SELECT marketplace.paychangu_read(NULL,'webhook',NULL,$1) AS result",
        [ref],
      );
      if (p) await reconcile(p);
    },
  };
}
