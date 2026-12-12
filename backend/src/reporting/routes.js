import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function reportingRouter(auth, service, role) {
  const r = Router();
  r.get(
    "/summary",
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAuth(auth),
    requireRole(role),
    async (req, res) =>
      res.json(await service.summary(req.auth, role, req.query)),
  );
  return r;
}
