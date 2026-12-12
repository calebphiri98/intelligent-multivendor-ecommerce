import { Router } from "express";
import { AuthError, unauth } from "./security.js";
// Per-process IP throttling, bounded memory. Do not enable trust proxy without a trusted proxy topology.
function limiter(max, windowMs = 600000) {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now(),
      ip = req.ip || "unknown";
    if (buckets.size >= 10000) {
      for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k);
    }
    let b = buckets.get(ip);
    if (!b || b.until <= now) {
      if (buckets.size >= 10000 && !buckets.has(ip))
        return next(new AuthError(503, "AUTH_BUSY", "Try again later"));
      b = { n: 0, until: now + windowMs };
      buckets.set(ip, b);
    }
    if (++b.n > max) {
      res.set("Retry-After", String(Math.ceil((b.until - now) / 1000)));
      return next(
        new AuthError(
          429,
          "RATE_LIMITED",
          "Too many requests; try again later",
        ),
      );
    }
    next();
  };
}
export const requireAuth = (service) => async (req, _res, next) => {
  const header = req.get("authorization") || "";
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(header);
  if (!match) throw unauth();
  req.auth = await service.authenticate(match[1]);
  next();
};
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.auth?.user) return next(unauth());
    if (!req.auth.user.roles.some((r) => roles.includes(r)))
      return next(new AuthError(403, "FORBIDDEN", "Insufficient permissions"));
    next();
  };
export function authRouter(service) {
  const r = Router(),
    auth = requireAuth(service),
    loginLimit = limiter(15),
    registerLimit = limiter(10),
    recoveryLimit = limiter(5),
    refreshLimit = limiter(60),
    changeLimit = limiter(10);
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.post("/register/buyer", registerLimit, async (req, res) =>
    res.status(201).json(await service.register(req.body, "buyer")),
  );
  r.post("/register/seller", registerLimit, async (req, res) =>
    res.status(201).json(await service.register(req.body, "seller")),
  );
  r.post("/login", loginLimit, async (req, res) =>
    res.json(await service.login(req.body)),
  );
  r.post("/refresh", refreshLimit, async (req, res) =>
    res.json(await service.refresh(req.body)),
  );
  r.get("/me", auth, (req, res) => res.json({ user: req.auth.user }));
  r.patch("/me", auth, async (req, res) =>
    res.json({ user: await service.profile(req.auth, req.body) }),
  );
  r.post("/logout", auth, async (req, res) => {
    await service.logout(req.auth);
    res.status(204).end();
  });
  r.post("/change-password", auth, changeLimit, async (req, res) => {
    await service.changePassword(req.auth, req.body);
    res.status(204).end();
  });
  r.post("/forgot-password", recoveryLimit, async (req, res) => {
    await service.forgot(req.body);
    res
      .status(202)
      .json({
        message:
          "If the account is eligible, recovery instructions will be sent.",
      });
  });
  r.post("/reset-password", recoveryLimit, async (req, res) => {
    await service.reset(req.body);
    res.status(204).end();
  });
  return r;
}
