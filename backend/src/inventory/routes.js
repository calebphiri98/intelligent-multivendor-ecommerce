import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function inventoryRouter(auth, service, admin = false) {
  const r = Router();
  r.use(
    "/:pid/skus",
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAuth(auth),
    requireRole(admin ? "admin" : "seller"),
  );
  r.get("/:pid/skus", async (req, res) =>
    res.json(await service.list(req.auth, req.params.pid, admin)),
  );
  r.get("/:pid/skus/:kid/history", async (req, res) =>
    res.json(
      await service.history(
        req.auth,
        req.params.pid,
        req.params.kid,
        req.query,
        admin,
      ),
    ),
  );
  if (!admin) {
    r.post("/:pid/skus", async (req, res) =>
      res
        .status(201)
        .json({ sku: await service.add(req.auth, req.params.pid, req.body) }),
    );
    r.patch("/:pid/skus/:kid", async (req, res) =>
      res.json({
        sku: await service.edit(
          req.auth,
          req.params.pid,
          req.params.kid,
          req.body,
        ),
      }),
    );
    r.post("/:pid/skus/:kid/stock", async (req, res) =>
      res.json({
        sku: await service.adjust(
          req.auth,
          req.params.pid,
          req.params.kid,
          req.body,
        ),
      }),
    );
  }
  return r;
}
