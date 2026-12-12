import { createHmac, timingSafeEqual } from "node:crypto";
import { AuthError } from "../auth/security.js";
const unavailable = () =>
  new AuthError(
    503,
    "PAYMENT_UNAVAILABLE",
    "Payment provider unavailable; check payment status before retrying",
  );
const mismatch = () =>
  new AuthError(
    409,
    "PAYMENT_MISMATCH",
    "Payment details require reconciliation",
  );
export function paymentConfig(env = process.env) {
  if (!env.PAYCHANGU_SECRET_KEY?.trim()) return null;
  const key = env.PAYCHANGU_SECRET_KEY.trim(),
    mode = env.PAYCHANGU_MODE || "test",
    merchant = env.PAYCHANGU_MERCHANT_TAG,
    webhookSecret = env.PAYCHANGU_WEBHOOK_SECRET || "";
  if (
    !/^[A-Za-z0-9._~+\/-]+=*$/.test(key) ||
    /^(?:pub|pk|public)[_-]/i.test(key) ||
    (/^(?:sec|sk|secret)[_-](test|live)[_-]/i.exec(key)?.[1]?.toLowerCase() ??
      mode) !== mode ||
    !["test", "live"].includes(mode) ||
    !merchant ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(merchant)
  )
    throw new Error("Invalid PayChangu configuration");
  const url = (v) => {
    const u = new URL(v);
    if (
      u.username ||
      u.password ||
      u.hash ||
      !(
        u.protocol === "https:" ||
        (mode === "test" &&
          u.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(u.hostname))
      )
    )
      throw new Error("Invalid payment redirect URL");
    return u.toString();
  };
  if (
    mode === "live" &&
    (env.NODE_ENV !== "production" ||
      env.PAYCHANGU_ENABLE_LIVE !== "YES" ||
      !webhookSecret)
  )
    throw new Error("Live payments require explicit production configuration");
  if (mode === "test" && env.NODE_ENV === "production")
    throw new Error("Use a separate development database for test payments");
  return {
    key,
    mode,
    merchant,
    webhookSecret,
    callback: url(env.PAYCHANGU_CALLBACK_URL),
    returnUrl: url(env.PAYCHANGU_RETURN_URL),
  };
}
export function minorUnits(value) {
  if (
    typeof value === "number" &&
    (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER / 100)
  )
    throw mismatch();
  const s = String(value);
  if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(s)) throw mismatch();
  const [a, b = ""] = s.split(".");
  return BigInt(a) * 100n + BigInt(b.padEnd(2, "0"));
}
const modeMatches = (actual, mode) =>
  mode === "test" ? ["test", "sandbox"].includes(actual) : actual === "live";
export function checkoutLink(value, mode) {
  try {
    const u = new URL(value);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      u.hostname !==
        (mode === "test"
          ? "test-checkout.paychangu.com"
          : "checkout.paychangu.com")
    )
      throw mismatch();
    return u.toString();
  } catch {
    throw mismatch();
  }
}
export function verifyResult(body, p) {
  const d = body?.data;
  if (body?.status !== "success" || d?.status !== "success") return false;
  if (
    d.tx_ref !== p.txRef ||
    d.currency !== p.currency ||
    !modeMatches(d.mode, p.mode) ||
    minorUnits(d.amount) !== minorUnits(p.amount)
  )
    throw mismatch();
  return true;
}
export function validSignature(raw, signature, secret) {
  if (
    !secret ||
    !Buffer.isBuffer(raw) ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/i.test(signature)
  )
    return false;
  return timingSafeEqual(
    createHmac("sha256", secret).update(raw).digest(),
    Buffer.from(signature, "hex"),
  );
}
export function createProvider(config, fetcher = fetch) {
  async function request(path, body) {
    let response, data;
    try {
      response = await fetcher("https://api.paychangu.com" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${config.key}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      data = await response.json();
    } catch {
      throw unavailable();
    }
    if (!response.ok) throw unavailable();
    return data;
  }
  return {
    async initiate(p) {
      const result = await request("/payment", {
        amount: p.amount,
        currency: p.currency,
        tx_ref: p.txRef,
        callback_url: config.callback,
        return_url: config.returnUrl,
        customization: {
          title: "Marketplace order",
          description: "Payment for your marketplace order",
        },
      });
      const d = result?.data?.data;
      if (
        result?.status !== "success" ||
        d?.tx_ref !== p.txRef ||
        d.currency !== p.currency ||
        !modeMatches(d.mode, p.mode) ||
        minorUnits(d.amount) !== minorUnits(p.amount)
      )
        throw mismatch();
      return checkoutLink(result.data.checkout_url, p.mode);
    },
    async verify(p) {
      return verifyResult(
        await request("/verify-payment/" + encodeURIComponent(p.txRef)),
        p,
      );
    },
  };
}
