import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  databaseIdentity,
  runtimeRecommendationOptions,
  liveWorkerOptions,
} from "../src/recommendations/runtime.js";
const api =
  "postgresql://marketplace_api:example@ep-demo.neon.tech/neondb?sslmode=verify-full";
const reader = api.replace("marketplace_api", "marketplace_ml_live_reader");
const identity = databaseIdentity(api, "marketplace_api");
const env = {
  NODE_ENV: "production",
  MARKETPLACE_ENABLE_LIVE_AI: "YES",
  MARKETPLACE_LIVE_DATABASE_ID: identity,
  MARKETPLACE_LIVE_MODEL_DIR: resolve("models", identity),
};
const config = { mode: "production", databaseUrl: api };
test("test mode unchanged; production AI opt-in", () => {
  assert.deepEqual(runtimeRecommendationOptions({}, { mode: "development" }), {
    mode: "test",
  });
  assert.equal(runtimeRecommendationOptions({}, config), null);
  assert.throws(() =>
    runtimeRecommendationOptions(env, { mode: "development" }),
  );
});
test("live API has explicitly live loader and matching directory", () => {
  const opts = runtimeRecommendationOptions(env, config);
  assert.equal(opts.mode, "live");
  assert.equal(typeof opts.loadCollaborative, "function");
  assert.throws(() =>
    runtimeRecommendationOptions(
      { ...env, MARKETPLACE_LIVE_DATABASE_ID: "wrong" },
      config,
    ),
  );
  assert.throws(() =>
    runtimeRecommendationOptions(
      { ...env, MARKETPLACE_LIVE_MODEL_DIR: resolve("models", "test") },
      config,
    ),
  );
});
test("database identity binds endpoint and database, not password or role", () => {
  assert.equal(
    databaseIdentity(reader, "marketplace_ml_live_reader"),
    identity,
  );
  assert.notEqual(
    databaseIdentity(api.replace("/neondb", "/other"), "marketplace_api"),
    identity,
  );
  assert.throws(() =>
    databaseIdentity(
      api.replace("ep-demo", "ep-demo-pooler"),
      "marketplace_api",
    ),
  );
});
test("worker rejects test reader, API credentials, payment and cloud secrets", () => {
  const e = { ...env, MARKETPLACE_LIVE_READER_URL: reader };
  assert.deepEqual(liveWorkerOptions(e), {
    url: reader,
    directory: env.MARKETPLACE_LIVE_MODEL_DIR,
  });
  for (const extra of [
    { DATABASE_URL: api },
    { PAYCHANGU_SECRET_KEY: "x" },
    { CLOUDINARY_API_SECRET: "x" },
    {
      MARKETPLACE_LIVE_READER_URL: reader.replace(
        "ml_live_reader",
        "ml_reader",
      ),
    },
    { NODE_ENV: "development" },
  ])
    assert.throws(() => liveWorkerOptions({ ...e, ...extra }));
});
