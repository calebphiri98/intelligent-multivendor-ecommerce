import { isIP } from "node:net";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { databaseIdentity } from "../recommendations/runtime.js";

const directoryDefault = fileURLToPath(
  new URL("../../../frontend/dist/", import.meta.url),
);
export const proxyAddress = "172.29.73.2";
const peer = (ip) => String(ip ?? "").replace(/^::ffff:/, "");
export function productionCandidate(env, config, directory = directoryDefault) {
  if (config.mode !== "production") {
    if (env.MARKETPLACE_PRODUCTION_CANDIDATE === "YES")
      throw new Error("Production candidate requires production mode");
    return null;
  }
  if (
    env.MARKETPLACE_PRODUCTION_CANDIDATE !== "YES" ||
    env.MARKETPLACE_SERVE_STOREFRONT === "YES" ||
    config.host !== "0.0.0.0" ||
    config.port !== 5000
  )
    throw new Error("Explicit private-proxy production candidate required");
  if (config.origins.length !== 1) throw new Error("One HTTPS origin required");
  const u = new URL(config.origins[0]);
  if (
    u.protocol !== "https:" ||
    u.port ||
    u.username ||
    u.password ||
    u.origin !== config.origins[0] ||
    !u.hostname.includes(".") ||
    isIP(u.hostname) ||
    /\.(?:localhost|local|invalid|test|example)$/.test(u.hostname) ||
    u.hostname === "example.com" ||
    u.hostname.endsWith(".example.com")
  )
    throw new Error("Real HTTPS domain required");
  if (
    env.IMAGE_STORAGE_PROVIDER !== "cloudinary" ||
    env.CLOUDINARY_ENABLE_PRODUCTION !== "YES" ||
    env.PAYCHANGU_ENABLE_LIVE !== "NO" ||
    env.PAYCHANGU_MODE !== "live" ||
    Object.keys(env).some(
      (k) =>
        k.startsWith("PAYCHANGU_") &&
        !["PAYCHANGU_ENABLE_LIVE", "PAYCHANGU_MODE"].includes(k) &&
        env[k],
    )
  )
    throw new Error(
      "Candidate requires production image storage and disabled payments",
    );
  if (
    env.MARKETPLACE_ENABLE_LIVE_AI !== "YES" ||
    env.MARKETPLACE_LIVE_READER_URL ||
    env.MARKETPLACE_OWNER_URL ||
    env.STAGING_OWNER_URL
  )
    throw new Error("Separate live worker credentials required");
  const identity = databaseIdentity(config.databaseUrl, "marketplace_api");
  if (
    env.MARKETPLACE_LIVE_DATABASE_ID !== identity ||
    env.MARKETPLACE_LIVE_MODEL_DIR !== `/app/models/${identity}`
  )
    throw new Error("Database-specific model directory required");
  if (
    env.PASSWORD_RESET_URL &&
    new URL(env.PASSWORD_RESET_URL).origin !== u.origin
  )
    throw new Error("Recovery URL must match storefront");
  if (
    !existsSync(join(directory, "index.html")) ||
    !statSync(join(directory, "index.html")).isFile() ||
    !existsSync(join(directory, "assets")) ||
    !statSync(join(directory, "assets")).isDirectory()
  )
    throw new Error("Compiled storefront missing");
  return { directory, host: u.host, identity };
}
export function trustCandidateProxy(ip, index) {
  return index === 0 && peer(ip) === proxyAddress;
}
export function candidateIngress(candidate) {
  return (req, res, next) => {
    const socket = peer(req.socket.remoteAddress);
    if (
      (socket === "127.0.0.1" || socket === "::1") &&
      req.method === "GET" &&
      ["/api/v1/health/live", "/api/v1/health/ready"].includes(req.path)
    )
      return next();
    const forwarded = req.get("x-forwarded-for") ?? "";
    if (
      socket !== proxyAddress ||
      req.get("x-forwarded-proto") !== "https" ||
      req.get("host") !== candidate.host ||
      !isIP(forwarded)
    )
      return res
        .status(403)
        .json({
          error: {
            code: "PROXY_REQUIRED",
            message: "Trusted HTTPS proxy required",
          },
        });
    return next();
  };
}
