import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function notificationRouter(auth, service) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.use(requireAuth(auth), requireRole("buyer", "seller", "admin"));
  r.get("/", async (req, res) =>
    res.json(await service.list(req.auth, req.query)),
  );
  r.post("/read-all", async (req, res) =>
    res.json(await service.markAllRead(req.auth, req.body)),
  );
  r.post("/:id/read", async (req, res) =>
    res.json({
      notification: await service.markRead(req.auth, req.params.id, req.body),
    }),
  );
  return r;
}
