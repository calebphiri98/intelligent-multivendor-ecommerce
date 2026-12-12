import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function supportRouter(auth, service) {
  const r = Router();
  r.use(
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAuth(auth),
    requireRole("buyer", "seller", "admin"),
  );
  r.get("/cases", async (req, res) =>
    res.json(await service.list(req.auth, req.query)),
  );
  r.post("/cases", requireRole("buyer", "seller"), async (req, res) =>
    res.status(201).json({ case: await service.open(req.auth, req.body) }),
  );
  r.get("/cases/:id", async (req, res) =>
    res.json({ case: await service.detail(req.auth, req.params.id) }),
  );
  r.get("/cases/:id/messages", async (req, res) =>
    res.json(await service.messages(req.auth, req.params.id, req.query)),
  );
  r.post("/cases/:id/messages", async (req, res) =>
    res
      .status(201)
      .json({
        message: await service.reply(req.auth, req.params.id, req.body),
      }),
  );
  r.post("/cases/:id/status", requireRole("admin"), async (req, res) =>
    res.json({ case: await service.update(req.auth, req.params.id, req.body) }),
  );
  return r;
}
