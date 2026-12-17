import { requireAuth, requireRole } from "../auth/routes.js";
export function registerRecommendationRoutes(app, auth, service) {
  app.get("/api/v1/products/:id/similar", async (req, res) =>
    res.json(await service.related(req.params.id)),
  );
  if (auth)
    app.get(
      "/api/v1/admin/recommendation-readiness",
      requireAuth(auth),
      requireRole("admin"),
      async (req, res) => res.json(await service.readiness(req.auth)),
    );
  if (auth)
    app.get(
      "/api/v1/admin/recommendation-metrics",
      requireAuth(auth),
      requireRole("admin"),
      async (req, res) => res.json(await service.metrics(req.auth)),
    );
  if (auth)
    app.get(
      "/api/v1/buyer/recommendations",
      requireAuth(auth),
      requireRole("buyer"),
      async (req, res) => res.json(await service.personal(req.auth)),
    );
}
