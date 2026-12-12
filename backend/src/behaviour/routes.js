import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function behaviourRouter(auth, service) {
  const r = Router();
  r.post(
    "/",
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAuth(auth),
    requireRole("buyer"),
    async (req, res) => {
      const result = await service.record(req.auth, req.body);
      if (result.reason === "rate_limited") res.set("Retry-After", "60");
      res.status(result.reason === "rate_limited" ? 429 : 200).json(result);
    },
  );
  return r;
}
