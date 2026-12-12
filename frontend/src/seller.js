export function price(value) {
  const s = String(value).trim();
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(s) || Number(s) <= 0)
    throw new Error("Enter a positive price with up to two decimal places.");
  return s;
}
export function stock(value) {
  const s = String(value).trim();
  if (!/^\d+$/.test(s) || Number(s) > 100000000)
    throw new Error("Enter a whole stock quantity between 0 and 100,000,000.");
  return Number(s);
}
export function skuPayload(f) {
  const p = price(f.price),
    sale = f.salePrice?.trim() ? price(f.salePrice) : null;
  if (sale !== null && Number(sale) >= Number(p))
    throw new Error("Sale price must be lower than regular price.");
  const skuCode = f.skuCode.trim(),
    label = f.label.trim();
  if (!skuCode || !label)
    throw new Error("SKU code and variant label are required.");
  const optionName = (f.optionName || "").trim(),
    optionValue = (f.optionValue || "").trim();
  if (
    Boolean(optionName) !== Boolean(optionValue) ||
    optionName.length > 60 ||
    optionValue.length > 200
  )
    throw new Error("Provide both option name and value, or leave both blank.");
  return {
    skuCode,
    label,
    price: p,
    salePrice: sale,
    stock: stock(f.stock),
    options: optionName ? { [optionName]: optionValue } : {},
  };
}
export function stockPayload(current, value, reason) {
  const next = stock(value);
  if (next === current || !reason.trim() || reason.length > 500)
    throw new Error("Enter a different quantity and a reason.");
  return { expectedStock: current, newStock: next, reason: reason.trim() };
}
export function nextSellerStatus(g) {
  if (g?.payment_eligible !== true) return null;
  return (
    {
      pending: "confirmed",
      confirmed: "processing",
      processing: "ready",
      ...(g.fulfillment_method === "delivery" ? { ready: "dispatched" } : {}),
    }[g.status] || null
  );
}
export function transitionPayload(g, carrier = "", tracking = "") {
  const status = nextSellerStatus(g);
  if (!status) throw new Error("No eligible seller transition.");
  const body = { expectedStatus: g.status, status };
  if (status === "dispatched") {
    if (!carrier.trim() || carrier.length > 120 || tracking.length > 120)
      throw new Error("Enter valid shipment information.");
    body.carrier = carrier.trim();
    if (tracking.trim()) body.trackingReference = tracking.trim();
  }
  return body;
}
export function moveImage(ids, index, delta) {
  if (
    ![1, -1].includes(delta) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= ids.length ||
    index + delta < 0 ||
    index + delta >= ids.length
  )
    throw new Error("Invalid image position");
  const result = [...ids];
  [result[index], result[index + delta]] = [
    result[index + delta],
    result[index],
  ];
  return result;
}
