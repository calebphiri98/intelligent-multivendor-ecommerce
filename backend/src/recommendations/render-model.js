import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { ALS_CONFIG, validateALS } from "./als-model.js";
export const RENDER_MODEL_LIMIT = 900 * 1024;
export const RENDER_MODEL_PATH = "/etc/secrets/omnishop-als-test.json";
const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
export function wrapRenderModel(model, identity) {
  if (!/^[a-f0-9]{64}$/.test(identity))
    throw new Error("Invalid sandbox database identity");
  validateALS(model, "test");
  if (model.completed !== ALS_CONFIG.iterations)
    throw new Error("Incomplete model");
  const payload = { identity, model };
  return JSON.stringify({ ...payload, sha256: hash(payload) });
}
export function parseRenderModel(body, identity) {
  if (Buffer.byteLength(body) > RENDER_MODEL_LIMIT)
    throw new Error("Hosted model size limit");
  const { identity: actual, model, sha256 } = JSON.parse(body);
  if (actual !== identity || sha256 !== hash({ identity: actual, model }))
    throw new Error("Hosted model identity or integrity mismatch");
  validateALS(model, "test");
  if (model.completed !== ALS_CONFIG.iterations)
    throw new Error("Incomplete model");
  return model;
}
// Render secret files are immutable for a deployment. Never expose model data to the API client.
export async function renderRecommendationOptions(
  env,
  demo,
  { path = RENDER_MODEL_PATH, log = console.log } = {},
) {
  let model = null;
  if (env.MARKETPLACE_RENDER_COLLABORATIVE === "YES") {
    try {
      if ((await stat(path)).size > RENDER_MODEL_LIMIT) throw new Error("size");
      model = parseRenderModel(await readFile(path, "utf8"), demo.identity);
      log(
        "Sandbox ALS artifact validated; current consent/population signature required on each use.",
      );
    } catch {
      log(
        "Sandbox ALS artifact unavailable or invalid; content fallback active.",
      );
    }
  }
  return { mode: "test", loadCollaborative: async () => model };
}
