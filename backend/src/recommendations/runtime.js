import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { loadALS } from "./als-model.js";
import { readerUrl } from "./training-export.js";

export function databaseIdentity(raw, role) {
  const u = new URL(raw);
  if (
    !["postgres:", "postgresql:"].includes(u.protocol) ||
    decodeURIComponent(u.username) !== role ||
    !u.password ||
    !u.hostname.endsWith(".neon.tech") ||
    u.hostname.includes("-pooler") ||
    !u.pathname.slice(1) ||
    u.searchParams.get("sslmode") !== "verify-full"
  )
    throw new Error("Restricted direct Neon database required");
  return createHash("sha256")
    .update(`${u.hostname.toLowerCase()}${u.pathname}`)
    .digest("hex");
}
function liveDirectory(env, identity) {
  const dir = env.MARKETPLACE_LIVE_MODEL_DIR;
  if (
    !dir ||
    !isAbsolute(dir) ||
    resolve(dir) !== dir ||
    dir.split(/[\\/]/).at(-1) !== identity
  )
    throw new Error(
      "Absolute, database-specific live model directory required",
    );
  if (env.MARKETPLACE_LIVE_DATABASE_ID !== identity)
    throw new Error("Live database identity mismatch");
  return dir;
}
export function runtimeRecommendationOptions(env, config) {
  const flag = env.MARKETPLACE_ENABLE_LIVE_AI;
  if (flag !== undefined && !["YES", "NO"].includes(flag))
    throw new Error("Invalid live AI setting");
  if (config.mode !== "production") {
    if (flag === "YES") throw new Error("Live AI requires production mode");
    return { mode: "test" };
  }
  if (flag !== "YES") return null;
  const identity = databaseIdentity(config.databaseUrl, "marketplace_api");
  const directory = liveDirectory(env, identity);
  return { mode: "live", loadCollaborative: () => loadALS(directory, "live") };
}
export function liveWorkerOptions(env) {
  if (
    env.NODE_ENV !== "production" ||
    env.MARKETPLACE_ENABLE_LIVE_AI !== "YES" ||
    env.DATABASE_URL ||
    env.MARKETPLACE_OWNER_URL ||
    env.PAYCHANGU_SECRET_KEY ||
    env.CLOUDINARY_API_SECRET
  )
    throw new Error("Dedicated production ML worker required");
  const url = readerUrl(env.MARKETPLACE_LIVE_READER_URL, "live");
  const identity = databaseIdentity(url, "marketplace_ml_live_reader");
  return { url, directory: liveDirectory(env, identity) };
}
