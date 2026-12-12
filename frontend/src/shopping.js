// Pure helpers for the server's existing shopping and payment contracts.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validQuantity(value, stock = 10000) {
  const n = Number(value);
  return (
    Number.isSafeInteger(n) && n >= 1 && n <= Math.min(10000, Number(stock))
  );
}
export function checkoutPayload(cart, addressId, fulfillment, requestKey) {
  if (
    !cart?.checkoutReady ||
    !Array.isArray(cart.items) ||
    !cart.items.length ||
    cart.items.length > 100 ||
    !UUID.test(addressId) ||
    !UUID.test(requestKey) ||
    !["delivery", "collection"].includes(fulfillment)
  )
    throw new Error("Review your cart and address before checking out.");
  const lines = cart.items.map((x) => {
    if (
      x.state !== "available" ||
      !UUID.test(x.sku_id) ||
      !validQuantity(x.quantity, x.stock) ||
      typeof x.unit_price !== "string" ||
      !/^(?:0|[1-9]\d{0,15})\.\d{2}$/.test(x.unit_price) ||
      !/[1-9]/.test(x.unit_price)
    )
      throw new Error("Cart prices or stock are unavailable.");
    return { skuId: x.sku_id, quantity: x.quantity, unitPrice: x.unit_price };
  });
  if (new Set(lines.map((x) => x.skuId.toLowerCase())).size !== lines.length)
    throw new Error("Duplicate cart items.");
  return { requestKey, addressId, fulfillment, lines };
}
export function paymentLink(payment) {
  if (
    payment?.status !== "pending" ||
    !["test", "live"].includes(payment.mode) ||
    typeof payment.checkoutUrl !== "string"
  )
    return null;
  try {
    const u = new URL(payment.checkoutUrl);
    return u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      u.hostname ===
        (payment.mode === "test"
          ? "test-checkout.paychangu.com"
          : "checkout.paychangu.com")
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function pendingKey(id) {
  if (!UUID.test(id)) throw new Error("Invalid buyer identity");
  return `marketplace.checkout.${id}`;
}
export function readPending(storage, id) {
  const value = storage.getItem(pendingKey(id));
  if (value === null) return null;
  const p = JSON.parse(value);
  if (
    !p ||
    !UUID.test(p.requestKey) ||
    !UUID.test(p.addressId) ||
    !Array.isArray(p.lines)
  )
    throw new Error(
      "Saved checkout is invalid. Check your orders before clearing browser data.",
    );
  return p;
}
export function savePending(storage, id, payload) {
  storage.setItem(pendingKey(id), JSON.stringify(payload));
}
export function clearPending(storage, id) {
  storage.removeItem(pendingKey(id));
}
