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
export function authRouter(service, origins = []) {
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
  // Browser-only cookie transport. Existing bearer API contracts are unchanged.
  const browser = (req, _res, next) => {
    const origin = req.get("origin");
    if (
      !origin ||
      !origins.includes(origin) ||
      req.get("x-marketplace-session") !== "1"
    )
      throw new AuthError(
        403,
        "BROWSER_ORIGIN_DENIED",
        "Browser session request denied",
      );
    const url = new URL(origin);
    const secure = url.protocol === "https:";
    if (
      !secure &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      )
    )
      throw new AuthError(
        403,
        "BROWSER_ORIGIN_DENIED",
        "Browser session request denied",
      );
    req.browserCookie = {
      name: secure ? "__Secure-omni_refresh" : "omni_refresh_dev",
      options: {
        httpOnly: true,
        secure,
        sameSite: "strict",
        path: "/api/v1/auth/browser",
      },
    };
    next();
  };
  const readCookie = (req) => {
    const name = req.browserCookie.name;
    const values = (req.get("cookie") || "")
      .split(";")
      .map((x) => x.trim())
      .filter((x) => x.startsWith(name + "="));
    if (values.length !== 1) return null;
    const value = values[0].slice(name.length + 1);
    return /^[a-f0-9]{64}$/.test(value) ? value : null;
  };
  const sendSession = (req, res, data, status = 200) => {
    const { refreshToken, refreshExpiresIn, ...publicSession } = data;
    if (
      !/^[a-f0-9]{64}$/.test(refreshToken || "") ||
      !Number.isInteger(refreshExpiresIn) ||
      refreshExpiresIn < 1 ||
      refreshExpiresIn > 604800
    )
      throw new AuthError(500, "SESSION_ERROR", "Unable to establish session");
    res.cookie(req.browserCookie.name, refreshToken, {
      ...req.browserCookie.options,
      maxAge: refreshExpiresIn * 1000,
    });
    res.status(status).json(publicSession);
  };
  const startBrowser = (role) => async (req, res) => {
    const data = role
      ? await service.register(req.body, role)
      : await service.login(req.body);
    const previous = readCookie(req);
    if (previous) await service.logoutBrowser(previous);
    sendSession(req, res, data, role ? 201 : 200);
  };
  r.post("/browser/login", browser, loginLimit, startBrowser(null));
  r.post(
    "/browser/register/buyer",
    browser,
    registerLimit,
    startBrowser("buyer"),
  );
  r.post(
    "/browser/register/seller",
    browser,
    registerLimit,
    startBrowser("seller"),
  );
  r.post("/browser/refresh", browser, refreshLimit, async (req, res) => {
    const raw = readCookie(req);
    try {
      if (!raw) throw unauth();
      // Other tabs may still have unexpired access tokens; logout/reset revokes all.
      sendSession(
        req,
        res,
        await service.refresh({ refreshToken: raw }, { preserveAccess: true }),
      );
    } catch (error) {
      if (error.status === 401)
        res.clearCookie(req.browserCookie.name, req.browserCookie.options);
      throw error;
    }
  });
  r.post("/browser/logout", browser, async (req, res) => {
    const raw = readCookie(req);
    if (raw) await service.logoutBrowser(raw);
    res.clearCookie(req.browserCookie.name, req.browserCookie.options);
    res.status(204).end();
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
    res.status(202).json({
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
