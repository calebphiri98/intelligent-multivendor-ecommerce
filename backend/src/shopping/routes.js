import { Router } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
import { only } from "../auth/security.js";
export function shoppingRouter(auth, service) {
  const r = Router();
  r.use(
    ["/cart", "/wishlist", "/privacy"],
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireAuth(auth),
    requireRole("buyer"),
  );
  r.get("/cart", async (req, res) => res.json(await service.cart(req.auth)));
  r.put("/cart/items/:skuId", async (req, res) =>
    res.json(await service.setQuantity(req.auth, req.params.skuId, req.body)),
  );
  r.delete("/cart/items/:skuId", async (req, res) => {
    only(req.body ?? {}, []);
    res.json(await service.removeCart(req.auth, req.params.skuId));
  });
  r.get("/wishlist", async (req, res) =>
    res.json(await service.wishlist(req.auth)),
  );
  r.put("/wishlist/items/:productId", async (req, res) => {
    only(req.body ?? {}, []);
    res.json(await service.addWishlist(req.auth, req.params.productId));
  });
  r.delete("/wishlist/items/:productId", async (req, res) => {
    only(req.body ?? {}, []);
    res.json(await service.removeWishlist(req.auth, req.params.productId));
  });
  r.get("/privacy", async (req, res) =>
    res.json(await service.privacy(req.auth)),
  );
  r.put("/privacy", async (req, res) =>
    res.json(await service.setPrivacy(req.auth, req.body)),
  );
  return r;
}
