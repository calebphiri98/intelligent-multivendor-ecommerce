import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
import { only } from "../auth/security.js";
export function sellerRouter(authService, service) {
  const r = Router(),
    auth = requireAuth(authService),
    seller = requireRole("seller");
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.get("/", async (req, res) => res.json(await service.listPublic(req.query)));
  r.get("/me", auth, seller, async (req, res) =>
    res.json({ seller: await service.own(req.auth) }),
  );
  r.patch("/me", auth, seller, async (req, res) =>
    res.json({ seller: await service.update(req.auth, req.body) }),
  );
  r.post("/me/resubmit", auth, seller, async (req, res) => {
    only(req.body ?? {}, []);
    res.json({ seller: await service.resubmit(req.auth) });
  });
  r.get("/me/dashboard", auth, seller, async (req, res) =>
    res.json(await service.dashboard(req.auth)),
  );
  r.get("/storefront/:slug", async (req, res) =>
    res.json({ seller: await service.publicBySlug(req.params.slug) }),
  );
  return r;
}
export function adminSellerRouter(authService, service) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.use(requireAuth(authService), requireRole("admin"));
  r.get("/", async (req, res) => res.json(await service.listAdmin(req.query)));
  r.get("/:id", async (req, res) =>
    res.json({ seller: await service.getAdmin(req.params.id) }),
  );
  r.post("/:id/status", async (req, res) =>
    res.json({
      seller: await service.transition(req.auth, req.params.id, req.body),
    }),
  );
  return r;
}
