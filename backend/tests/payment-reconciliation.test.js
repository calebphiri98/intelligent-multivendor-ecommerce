import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createPaymentService } from "../src/payments/service.js";
import { reconcilePayments } from "../scripts/reconcile-payments.js";
const id = "00000000-0000-4000-8000-000000000001",
  id2 = "00000000-0000-4000-8000-000000000002";
const cfg = { mode: "test", merchant: "sandbox", webhookSecret: "fixture" };
const actor = { user: { id, roles: ["admin"] } };
const p = {
  id,
  orderId: id2,
  txRef: id,
  merchantTag: cfg.merchant,
  mode: "test",
  status: "pending",
  amount: "100.00",
  currency: "MWK",
};
test("queue is admin-only, bounded, server-mode scoped, paginated", async () => {
  const service = createPaymentService(
    {
      query: async (sql, args) => {
        assert.match(sql, /paychangu_reconciliation_queue/);
        assert.deepEqual(args, [id, "sandbox", "test", null, 1]);
        return { rows: [{ result: [p, { ...p, id: id2 }] }] };
      },
    },
    cfg,
    {},
  );
  const r = await service.reconciliationQueue(actor, { limit: "1" });
  assert.equal(r.items.length, 1);
  assert.equal(r.nextCursor, id);
  assert.equal(r.mode, "test");
  for (const q of [
    { limit: "21" },
    { limit: ["1"] },
    { mode: "live" },
    { after: "bad" },
  ])
    await assert.rejects(service.reconciliationQueue(actor, q), {
      code: "INVALID_INPUT",
    });
  await assert.rejects(
    service.reconciliationQueue({ user: { id, roles: ["buyer"] } }, {}),
    { code: "FORBIDDEN" },
  );
});
test("concurrent checks for a reference share verification and confirmation", async () => {
  let verifies = 0,
    writes = 0;
  const service = createPaymentService(
    {
      query: async (sql) => ({
        rows: [
          {
            result: sql.includes("confirm")
              ? (writes++, { ...p, status: "paid" })
              : p,
          },
        ],
      }),
    },
    cfg,
    {
      verify: async () => {
        verifies++;
        await new Promise((r) => setTimeout(r, 10));
        return true;
      },
    },
  );
  const rs = await Promise.all([
    service.verify(actor, "admin", id2, {}),
    service.verify(actor, "admin", id2, {}),
  ]);
  assert.equal(verifies, 1);
  assert.equal(writes, 1);
  assert.ok(rs.every((r) => r.status === "paid"));
});
test("unconfirmed and unavailable payments never mutate and can be rechecked", async () => {
  let calls = 0;
  const service = createPaymentService(
    {
      query: async (sql) => {
        assert.doesNotMatch(sql, /confirm/);
        return { rows: [{ result: p }] };
      },
    },
    cfg,
    {
      verify: async () => {
        if (++calls === 1) throw Error("offline");
        return false;
      },
    },
  );
  await assert.rejects(service.verify(actor, "admin", id2, {}));
  assert.equal(
    (await service.verify(actor, "admin", id2, {})).status,
    "pending",
  );
  assert.equal(calls, 2);
});
test("signed contradictory references are rejected before database access", async () => {
  const service = createPaymentService(
    { query: async () => assert.fail("unexpected query") },
    cfg,
    {},
  );
  const raw = Buffer.from(
    JSON.stringify({ tx_ref: id, data: { tx_ref: id2 } }),
  );
  await assert.rejects(
    service.webhook(
      raw,
      createHmac("sha256", cfg.webhookSecret).update(raw).digest("hex"),
    ),
    { code: "INVALID_INPUT" },
  );
  await assert.rejects(service.webhook(raw, "0".repeat(64)), {
    code: "INVALID_SIGNATURE",
  });
});
const env = {
  NODE_ENV: "development",
  PAYCHANGU_MODE: "test",
  RECONCILE_ADMIN_EMAIL: "test@example.invalid",
  RECONCILE_ADMIN_PASSWORD: "fixture",
};
function mock(mode = "test", role = "admin") {
  const calls = [];
  return {
    calls,
    request: async (url, o) => {
      calls.push([url, o.method]);
      const value = url.endsWith("/login")
        ? { accessToken: "a".repeat(64), user: { roles: [role] } }
        : url.includes("/reconciliation?")
          ? { mode, items: [p], nextCursor: null }
          : url.endsWith("/verify")
            ? { payment: { ...p, status: "paid" } }
            : null;
      return new Response(value === null ? null : JSON.stringify(value), {
        status: value === null ? 204 : 200,
      });
    },
  };
}
test("operator preview never verifies or initiates a payment", async () => {
  const m = mock();
  const r = await reconcilePayments({ env, request: m.request, log: () => {} });
  assert.equal(r.listed, 1);
  assert.equal(r.paid, 0);
  assert.equal(m.calls.length, 3);
  assert.ok(
    !m.calls.some(([u]) => u.endsWith("/verify") || u.includes("initiate")),
  );
});
test("explicit apply uses existing verification and logs out", async () => {
  const m = mock();
  const r = await reconcilePayments({
    env,
    apply: true,
    request: m.request,
    log: () => {},
  });
  assert.equal(r.paid, 1);
  assert.equal(m.calls.filter(([u]) => u.endsWith("/verify")).length, 1);
  assert.ok(m.calls.at(-1)[0].endsWith("/logout"));
});
test("operator rejects live mode and wrong role without verification", async () => {
  for (const m of [mock("live"), mock("test", "buyer")]) {
    await assert.rejects(
      reconcilePayments({
        env,
        apply: true,
        request: m.request,
        log: () => {},
      }),
    );
    assert.ok(m.calls.at(-1)[0].endsWith("/logout"));
    assert.ok(!m.calls.some(([u]) => u.endsWith("/verify")));
  }
});
