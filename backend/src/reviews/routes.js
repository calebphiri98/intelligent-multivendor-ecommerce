import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function reviewRouter(auth, service) {
  const r = Router();
  const protect = (role) => [
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAuth(auth),
    requireRole(role),
  ];
  r.get("/products/:id/reviews", async (req, res) =>
    res.json(await service.publicList(req.params.id, req.query)),
  );
  if (auth) {
    r.get("/buyer/reviews", ...protect("buyer"), async (req, res) =>
      res.json(await service.buyerList(req.auth, req.query)),
    );
    r.post(
      "/buyer/order-items/:id/review",
      ...protect("buyer"),
      async (req, res) =>
        res
          .status(201)
          .json({
            review: await service.write(req.auth, req.params.id, req.body),
          }),
    );
    r.put(
      "/buyer/order-items/:id/review",
      ...protect("buyer"),
      async (req, res) =>
        res.json({
          review: await service.write(req.auth, req.params.id, req.body, true),
        }),
    );
    r.get("/admin/reviews", ...protect("admin"), async (req, res) =>
      res.json(await service.adminList(req.auth, req.query)),
    );
    r.post("/admin/reviews/:id/status", ...protect("admin"), async (req, res) =>
      res.json({
        review: await service.moderate(req.auth, req.params.id, req.body),
      }),
    );
  }
  return r;
}
