import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
export function publicCatalogueRouter(service) {
  const r = Router();
  r.get("/categories", async (_req, res) =>
    res.json(await service.categories()),
  );
  r.get("/products", async (req, res) =>
    res.json(await service.publicList(req.query)),
  );
  r.get("/products/:id", async (req, res) =>
    res.json({ product: await service.publicGet(req.params.id) }),
  );
  return r;
}
export function sellerCatalogueRouter(authService, service) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.use(requireAuth(authService), requireRole("seller"));
  r.get("/", async (req, res) =>
    res.json(await service.privateList(req.auth, req.query)),
  );
  r.post("/", async (req, res) =>
    res.status(201).json({ product: await service.create(req.auth, req.body) }),
  );
  r.get("/:id", async (req, res) =>
    res.json({ product: await service.privateGet(req.auth, req.params.id) }),
  );
  r.patch("/:id", async (req, res) =>
    res.json({
      product: await service.edit(req.auth, req.params.id, req.body),
    }),
  );
  for (const action of ["submit", "archive"])
    r.post(`/:id/${action}`, async (req, res) =>
      res.json({
        product: await service.action(
          req.auth,
          req.params.id,
          action,
          req.body,
        ),
      }),
    );
  return r;
}
export function adminCatalogueRouter(authService, service) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.use(requireAuth(authService), requireRole("admin"));
  r.get("/categories", async (_req, res) =>
    res.json(await service.categories(true)),
  );
  r.post("/categories", async (req, res) =>
    res
      .status(201)
      .json({ category: await service.category(req.auth, req.body) }),
  );
  r.patch("/categories/:id", async (req, res) =>
    res.json({
      category: await service.category(req.auth, req.body, req.params.id),
    }),
  );
  r.get("/products", async (req, res) =>
    res.json(await service.privateList(req.auth, req.query, true)),
  );
  r.get("/products/:id", async (req, res) =>
    res.json({
      product: await service.privateGet(req.auth, req.params.id, true),
    }),
  );
  r.post("/products/:id/status", async (req, res) =>
    res.json({
      product: await service.action(
        req.auth,
        req.params.id,
        "moderate",
        req.body,
      ),
    }),
  );
  return r;
}
