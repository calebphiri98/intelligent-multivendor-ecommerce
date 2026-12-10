import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";

async function withApp(checkDatabase, fn) {
  const server = createApp({
    origins: ["http://localhost:5173"],
    checkDatabase,
  }).listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
test("live and ready health endpoints", async () =>
  withApp(
    async () => ({ migration: 1 }),
    async (base) => {
      assert.equal((await fetch(`${base}/api/v1/health/live`)).status, 200);
      const res = await fetch(`${base}/api/v1/health/ready`);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        status: "ready",
        database: "connected",
      });
      assert.ok(res.headers.get("x-request-id"));
    },
  ));
test("readiness failure does not reveal details", async () =>
  withApp(
    async () => {
      throw new Error("private error");
    },
    async (base) => {
      const res = await fetch(`${base}/api/v1/health/ready`);
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), {
        status: "not_ready",
        database: "unavailable",
      });
    },
  ));
test("unknown route returns JSON 404", async () =>
  withApp(
    async () => {},
    async (base) => {
      const res = await fetch(`${base}/missing`);
      assert.equal(res.status, 404);
      assert.equal((await res.json()).error.code, "NOT_FOUND");
    },
  ));
test("CORS blocks unapproved origin", async () =>
  withApp(
    async () => {},
    async (base) => {
      const res = await fetch(`${base}/api/v1`, {
        headers: { Origin: "https://unapproved.invalid" },
      });
      assert.equal(res.status, 403);
    },
  ));
