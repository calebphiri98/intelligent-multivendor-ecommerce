import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function fulfilmentRouter(auth, service, role) {
  const r = Router(),
    protect = [
      (_req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
      },
      requireAuth(auth),
      requireRole(role),
    ];
  r.get("/order-groups/:id/fulfilment", ...protect, async (req, res) =>
    res.json({ group: await service.read(req.auth, role, req.params.id) }),
  );
  r.post("/order-groups/:id/fulfilment", ...protect, async (req, res) =>
    res.json({
      group: await service.change(req.auth, role, req.params.id, req.body),
    }),
  );
  return r;
}
