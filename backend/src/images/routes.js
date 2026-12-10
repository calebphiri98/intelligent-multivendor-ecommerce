import { Router, raw } from "express";
import { requireAuth, requireRole } from "../auth/routes.js";
import { AuthError } from "../auth/security.js";
const noCache = (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};
const bytes = (res, data, publicImage = false) => {
  res.set("Cache-Control", "no-store");
  if (publicImage) res.set("Cross-Origin-Resource-Policy", "cross-origin");
  res.type("image/webp").send(data);
};
const media = (req, _res, next) => {
  if (!req.is(["image/jpeg", "image/png", "image/webp"]))
    throw new AuthError(415, "UNSUPPORTED_IMAGE", "Use JPEG, PNG or WebP");
  if (
    req.get("Content-Encoding") &&
    !/^identity$/i.test(req.get("Content-Encoding"))
  )
    throw new AuthError(
      415,
      "UNSUPPORTED_IMAGE",
      "Compressed HTTP request bodies are not supported",
    );
  next();
};
export function publicImageRouter(service) {
  const r = Router();
  r.get("/products/:pid/images/:iid", async (req, res) =>
    bytes(res, await service.publicRead(req.params.pid, req.params.iid), true),
  );
  return r;
}
export function sellerImageRouter(auth, service) {
  const r = Router();
  r.use("/:pid/images", noCache, requireAuth(auth), requireRole("seller"));
  r.get("/:pid/images", async (req, res) =>
    res.json(await service.list(req.auth, req.params.pid)),
  );
  r.post(
    "/:pid/images",
    media,
    raw({ type: () => true, limit: "5mb", inflate: false }),
    async (req, res) =>
      res
        .status(201)
        .json({
          image: await service.upload(
            req.auth,
            req.params.pid,
            req.body,
            req.get("Content-Type").split(";")[0].trim().toLowerCase(),
          ),
        }),
  );
  r.put("/:pid/images/order", async (req, res) =>
    res.json(await service.reorder(req.auth, req.params.pid, req.body)),
  );
  r.get("/:pid/images/:iid", async (req, res) =>
    bytes(
      res,
      await service.privateRead(req.auth, req.params.pid, req.params.iid),
    ),
  );
  r.patch("/:pid/images/:iid", async (req, res) =>
    res.json({
      image: await service.edit(
        req.auth,
        req.params.pid,
        req.params.iid,
        req.body,
      ),
    }),
  );
  r.delete("/:pid/images/:iid", async (req, res) =>
    res.json(await service.remove(req.auth, req.params.pid, req.params.iid)),
  );
  return r;
}
export function adminImageRouter(auth, service) {
  const r = Router();
  r.use("/:pid/images", noCache, requireAuth(auth), requireRole("admin"));
  r.get("/:pid/images", async (req, res) =>
    res.json(await service.list(req.auth, req.params.pid, true)),
  );
  r.get("/:pid/images/:iid", async (req, res) =>
    bytes(
      res,
      await service.privateRead(req.auth, req.params.pid, req.params.iid, true),
    ),
  );
  return r;
}
