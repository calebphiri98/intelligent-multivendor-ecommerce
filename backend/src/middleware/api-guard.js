import { AuthError } from "../auth/security.js";

// Fixed windows per direct peer. Do not trust client-supplied forwarding headers.
// Separate provider webhook traffic from ordinary browser traffic.
export function apiGuard({
  limit = 600,
  webhookLimit = 300,
  windowMs = 60000,
  capacity = 10000,
  now = Date.now,
} = {}) {
  for (const value of [limit, webhookLimit, windowMs, capacity]) {
    if (!Number.isSafeInteger(value) || value < 1)
      throw new TypeError("Invalid API guard configuration");
  }
  const normal = new Map(),
    webhook = new Map();
  return (req, res, next) => {
    const encoding = req.get("Content-Encoding");
    if (encoding && encoding.trim().toLowerCase() !== "identity") {
      return next(
        new AuthError(
          415,
          "UNSUPPORTED_ENCODING",
          "Compressed HTTP request bodies are not supported",
        ),
      );
    }
    const isWebhook = /^\/payments\/paychangu\/webhook\/?$/i.test(req.path);
    const buckets = isWebhook ? webhook : normal,
      max = isWebhook ? webhookLimit : limit;
    const key = req.ip || "unknown",
      time = now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.until <= time) {
      if (buckets.size >= capacity) {
        for (const [ip, b] of buckets) if (b.until <= time) buckets.delete(ip);
        if (buckets.size >= capacity && !buckets.has(key)) {
          res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
          return next(
            new AuthError(503, "API_BUSY", "Service busy; retry later"),
          );
        }
      }
      bucket = { count: 0, until: time + windowMs };
      buckets.set(key, bucket);
    }
    if (bucket.count >= max) {
      res.set(
        "Retry-After",
        String(Math.max(1, Math.ceil((bucket.until - time) / 1000))),
      );
      return next(
        new AuthError(429, "RATE_LIMITED", "Too many requests; retry later"),
      );
    }
    bucket.count++;
    next();
  };
}
