import { requireAuth, requireRole } from "../auth/routes.js";
import { AuthError } from "../auth/security.js";
export function registerCategoryRoutes(app, auth, service) {
  app.post(
    "/api/v1/seller/categories",
    requireAuth(auth),
    requireRole("seller"),
    async (req, res) =>
      res
        .status(201)
        .json({ category: await service.create(req.auth, req.body) }),
  );
  app.get(
    "/api/v1/admin/category-supervision",
    requireAuth(auth),
    requireRole("admin"),
    async (req, res) => res.json(await service.supervise(req.auth)),
  );
  app.post(
    "/api/v1/admin/categories/:id/hide-sandbox",
    requireAuth(auth),
    requireRole("admin"),
    async (req, res) =>
      res.json({
        category: await service.hideSandbox(req.auth, req.params.id, req.body),
      }),
  );
  app.post(
    "/api/v1/admin/categories",
    requireAuth(auth),
    requireRole("admin"),
    () => {
      throw new AuthError(
        403,
        "FORBIDDEN",
        "Only sellers may create categories",
      );
    },
  );
}
