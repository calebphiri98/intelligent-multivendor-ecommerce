import test from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../src/config/env.js";
const env = {
  DATABASE_URL:
    "postgresql://test:test@example.invalid/neondb?sslmode=verify-full",
};
test("valid config", () => assert.equal(readConfig(env).port, 5000));
test("reject invalid port", () =>
  assert.throws(() => readConfig({ ...env, PORT: "5000x" })));
test("reject insecure TLS mode", () =>
  assert.throws(() =>
    readConfig({
      DATABASE_URL:
        "postgresql://test:test@example.invalid/neondb?sslmode=disable",
    }),
  ));
test("reject wildcard CORS", () =>
  assert.throws(() => readConfig({ ...env, CORS_ORIGIN: "*" })));
