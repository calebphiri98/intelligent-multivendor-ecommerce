import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function orderRouter(auth, service, role) {
  const r = Router();
  const protect = [
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAuth(auth),
    requireRole(role),
  ];
  if (role === "buyer") {
    r.use(["/addresses", "/checkout", "/orders", "/order-groups"], ...protect);
    r.get("/addresses", async (req, res) =>
      res.json(await service.addresses(req.auth)),
    );
    r.post("/addresses", async (req, res) =>
      res
        .status(201)
        .json({ address: await service.addAddress(req.auth, req.body) }),
    );
    r.post("/checkout", async (req, res) => {
      const result = await service.checkout(req.auth, req.body);
      res.status(result.replayed ? 200 : 201).json(result);
    });
    r.post("/order-groups/:id/cancel", async (req, res) =>
      res.json({
        group: await service.cancel(req.auth, role, req.params.id, req.body),
      }),
    );
  } else {
    r.use("/orders", ...protect);
    r.post("/orders/:id/cancel", async (req, res) =>
      res.json({
        group: await service.cancel(req.auth, role, req.params.id, req.body),
      }),
    );
  }
  r.get("/orders", async (req, res) =>
    res.json(await service.list(req.auth, role, req.query)),
  );
  r.get("/orders/:id", async (req, res) =>
    res.json({
      [role === "buyer" ? "order" : "group"]: await service.detail(
        req.auth,
        role,
        req.params.id,
      ),
    }),
  );
  return r;
}
