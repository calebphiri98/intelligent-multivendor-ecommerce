import { Router, raw } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function paymentRouter(auth, service, role) {
  const r = Router(),
    protect = [requireAuth(auth), requireRole(role)];
  if (role === "admin")
    r.get("/payments/reconciliation", ...protect, async (req, res) => {
      res.set("Cache-Control", "no-store");
      res.json(await service.reconciliationQueue(req.auth, req.query));
    });
  r.use(
    "/orders/:id/payment",
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    ...protect,
  );
  if (role === "buyer")
    r.post("/orders/:id/payment/initiate", async (req, res) =>
      res.json({
        payment: await service.initiate(
          req.auth,
          req.params.id,
          req.body ?? {},
        ),
      }),
    );
  r.get("/orders/:id/payment", async (req, res) =>
    res.json({ payment: await service.status(req.auth, role, req.params.id) }),
  );
  r.post("/orders/:id/payment/verify", async (req, res) =>
    res.json({
      payment: await service.verify(
        req.auth,
        role,
        req.params.id,
        req.body ?? {},
      ),
    }),
  );
  return r;
}
export function paymentWebhook(service) {
  const r = Router();
  r.post(
    "/",
    raw({ type: "application/json", limit: "100kb" }),
    async (req, res) => {
      await service.webhook(req.body, req.get("signature"));
      res.status(200).json({ received: true });
    },
  );
  return r;
}
