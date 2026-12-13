import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("payment routes enforce ownership identity, role and raw webhook body", async () => {
  const roles = { a: "buyer", b: "seller", c: "admin" },
    authService = {
      authenticate: async (t) => ({
        user: { id: roles[t[0]], roles: [roles[t[0]]] },
      }),
    };
  let received;
  const paymentService = {
    reconciliationQueue: async (a, q) => ({ actor: a.user.id, limit: q.limit }),
    initiate: async (a) => ({ actor: a.user.id }),
    status: async (a, r) => ({ actor: a.user.id, role: r }),
    verify: async (a, r) => ({ actor: a.user.id, role: r }),
    webhook: async (raw, sig) => {
      received = [raw.toString(), sig];
    },
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    authService,
    paymentService,
  }).listen(0, "127.0.0.1");
  await new Promise((r, j) => {
    server.once("listening", r);
    server.once("error", j);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (path, role, method = "GET", body) =>
    fetch(base + path, {
      method,
      headers: {
        ...(role ? { Authorization: `Bearer ${role.repeat(64)}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body } : {}),
    });
  try {
    assert.equal(
      (await call("/buyer/orders/abc/payment/initiate", null, "POST", "{}"))
        .status,
      401,
    );
    assert.equal(
      (await call("/buyer/orders/abc/payment/initiate", "b", "POST", "{}"))
        .status,
      403,
    );
    assert.equal((await call("/admin/orders/abc/payment", "a")).status, 403);
    assert.equal(
      (
        await (
          await call("/buyer/orders/abc/payment/initiate", "a", "POST", "{}")
        ).json()
      ).payment.actor,
      "buyer",
    );
    assert.equal(
      (await call("/admin/payments/reconciliation", null)).status,
      401,
    );
    assert.equal(
      (await call("/admin/payments/reconciliation", "a")).status,
      403,
    );
    assert.equal(
      (await call("/admin/payments/reconciliation", "b")).status,
      403,
    );
    const queue = await call("/admin/payments/reconciliation?limit=2", "c");
    assert.equal(queue.status, 200);
    assert.match(queue.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await queue.json(), { actor: "admin", limit: "2" });
    const payload = '{ "tx_ref": "test" }';
    assert.equal(
      (
        await fetch(base + "/payments/paychangu/webhook", {
          method: "POST",
          headers: { "Content-Type": "application/json", signature: "abc" },
          body: payload,
        })
      ).status,
      200,
    );
    assert.deepEqual(received, [payload, "abc"]);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
