import { Router } from "express";
import { AuthError, only } from "../auth/security.js";
import { requireAuth, requireRole } from "../auth/routes.js";
export function orderRouter(
  auth,
  service,
  role,
  { checkoutEnabled = true } = {},
) {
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
      if (!checkoutEnabled)
        throw new AuthError(
          503,
          "CHECKOUT_DISABLED",
          "Checkout is not enabled during release verification",
        );
      const result = await service.checkout(req.auth, req.body);
      res.status(result.replayed ? 200 : 201).json(result);
    });
    r.post("/orders/:id/edit", async (req, res) => {
      only(req.body ?? {}, []);
      if (!checkoutEnabled)
        throw new AuthError(
          503,
          "CHECKOUT_DISABLED",
          "Order editing requires checkout to be enabled",
        );
      res.json(await service.manage(req.auth, req.params.id, "edit"));
    });
    r.post("/orders/:id/cancel", async (req, res) => {
      only(req.body ?? {}, []);
      res.json(await service.manage(req.auth, req.params.id, "cancel"));
    });
    r.delete("/orders/:id", async (req, res) => {
      only(req.body ?? {}, []);
      res.json(await service.manage(req.auth, req.params.id, "delete"));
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
  r.get("/orders/:id", async (req, res) => {
    const detail = await service.detail(req.auth, role, req.params.id);
    if (role === "buyer" && !checkoutEnabled && detail.management?.canEdit)
      detail.management = {
        ...detail.management,
        canEdit: false,
        checkoutDisabled: true,
      };
    res.json({ [role === "buyer" ? "order" : "group"]: detail });
  });
  return r;
}
