import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  paymentConfig,
  minorUnits,
  verifyResult,
  checkoutLink,
  validSignature,
  createProvider,
} from "../src/payments/provider.js";
import { createPaymentService } from "../src/payments/service.js";
const cfg = {
  key: "sec-fake",
  mode: "test",
  merchant: "demo",
  webhookSecret: "fake-webhook",
  callback: "http://localhost:5173/payment/result",
  returnUrl: "http://localhost:5173/payment/result",
};
const uuid = "a1c5e370-3f12-4af4-9b12-71f415270ed1",
  p = {
    id: uuid,
    orderId: uuid,
    amount: "55.00",
    currency: "MWK",
    status: "pending",
    txRef: uuid,
    merchantTag: "demo",
    mode: "test",
    fresh: true,
    checkoutUrl: null,
  };
const actor = { user: { id: uuid } };
const result = (fields = {}) => ({
  status: "success",
  data: {
    status: "success",
    tx_ref: uuid,
    amount: 55,
    currency: "MWK",
    mode: "test",
    ...fields,
  },
});
test("requires exact transaction status, reference, amount, currency and mode", () => {
  assert.equal(verifyResult(result(), p), true);
  assert.equal(verifyResult(result({ status: "pending" }), p), false);
  for (const x of [
    { amount: 54 },
    { amount: 56 },
    { tx_ref: "wrong" },
    { currency: "USD" },
    { mode: "live" },
  ])
    assert.throws(() => verifyResult(result(x), p));
});
test("money conversion uses exact minor units", () => {
  assert.equal(minorUnits("55.01"), 5501n);
  assert.throws(() => minorUnits("55.001"));
  assert.throws(() => minorUnits(-1));
});
test("redirect restricted to correct PayChangu checkout origin", () => {
  assert.equal(
    checkoutLink("https://test-checkout.paychangu.com/123", "test"),
    "https://test-checkout.paychangu.com/123",
  );
  for (const u of [
    "https://evil.test/",
    "https://checkout.paychangu.com/1",
    "https://test-checkout.paychangu.com.evil.test/",
    "http://test-checkout.paychangu.com/",
  ])
    assert.throws(() => checkoutLink(u, "test"));
});
test("raw webhook HMAC rejects tampering", () => {
  const raw = Buffer.from('{"tx_ref":"x"}'),
    s = createHmac("sha256", cfg.webhookSecret).update(raw).digest("hex");
  assert.equal(validSignature(raw, s, cfg.webhookSecret), true);
  assert.equal(
    validSignature(
      Buffer.concat([raw, Buffer.from(" ")]),
      s,
      cfg.webhookSecret,
    ),
    false,
  );
});
test("configuration defaults disabled; live mode requires explicit production setup", () => {
  assert.equal(paymentConfig({}), null);
  assert.throws(() =>
    paymentConfig({
      PAYCHANGU_SECRET_KEY: "sec-fake",
      PAYCHANGU_MODE: "live",
      PAYCHANGU_MERCHANT_TAG: "demo",
    }),
  );
});
test("provider initiation sends database amount and unique reference", async () => {
  const provider = createProvider(cfg, async (url, options) => {
    assert.equal(url, "https://api.paychangu.com/payment");
    assert.equal(JSON.parse(options.body).amount, "55.00");
    assert.equal(JSON.parse(options.body).tx_ref, uuid);
    return {
      ok: true,
      json: async () => ({
        status: "success",
        data: {
          checkout_url: "https://test-checkout.paychangu.com/123",
          data: { tx_ref: uuid, amount: 55, currency: "MWK", mode: "sandbox" },
        },
      }),
    };
  });
  assert.equal(
    await provider.initiate(p),
    "https://test-checkout.paychangu.com/123",
  );
});
test("initiation rejects injected amount and ambiguous duplicate attempts", async () => {
  let calls = 0;
  const service = createPaymentService(
    { query: async () => ({ rows: [{ result: { ...p, fresh: false } }] }) },
    cfg,
    {
      initiate: async () => {
        calls++;
      },
    },
  );
  await assert.rejects(() => service.initiate(actor, uuid, { amount: 1 }));
  await assert.rejects(() => service.initiate(actor, uuid, {}), {
    code: "PAYMENT_RECONCILIATION_REQUIRED",
  });
  assert.equal(calls, 0);
});
test("verify writes confirmation only after provider success and rejects merchant switch", async () => {
  let writes = 0;
  const pool = {
    query: async (sql) => {
      if (sql.includes("confirm")) {
        writes++;
        return { rows: [{ result: { ...p, status: "paid" } }] };
      }
      return { rows: [{ result: p }] };
    },
  };
  assert.equal(
    (
      await createPaymentService(pool, cfg, {
        verify: async () => false,
      }).verify(actor, "buyer", uuid, {})
    ).status,
    "pending",
  );
  assert.equal(writes, 0);
  assert.equal(
    (
      await createPaymentService(pool, cfg, {
        verify: async () => true,
      }).verify(actor, "buyer", uuid, {})
    ).status,
    "paid",
  );
  assert.equal(writes, 1);
  await assert.rejects(
    () =>
      createPaymentService(
        pool,
        { ...cfg, merchant: "other" },
        { verify: async () => true },
      ).verify(actor, "buyer", uuid, {}),
    { code: "MERCHANT_CHANGED" },
  );
  assert.equal(writes, 1);
});
