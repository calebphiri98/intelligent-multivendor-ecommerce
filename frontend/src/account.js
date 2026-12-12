export function receiptPayload(group) {
  if (group?.payment_eligible !== true) return null;
  if (
    (group.fulfillment_method === "delivery" &&
      group.status === "dispatched") ||
    (group.fulfillment_method === "collection" && group.status === "ready")
  )
    return { expectedStatus: group.status, status: "delivered" };
  return null;
}
export function reviewPayload(rating, body) {
  const n = Number(rating);
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n > 5 ||
    typeof body !== "string" ||
    body.length > 4000
  )
    throw new Error(
      "Enter a rating from 1 to 5 and a review of up to 4,000 characters.",
    );
  return { rating: n, body: body.trim() || null };
}
export function supportPayload(category, subject, description, reference) {
  const fields = {
    general: null,
    product: "productId",
    seller: "sellerId",
    payment: "sellerOrderId",
    delivery: "sellerOrderId",
    order: "sellerOrderId",
  };
  if (
    !Object.hasOwn(fields, category) ||
    !subject.trim() ||
    subject.length > 160 ||
    !description.trim() ||
    description.length > 4000
  )
    throw new Error("Complete the case details.");
  const body = {
    category,
    subject: subject.trim(),
    description: description.trim(),
  };
  if (fields[category]) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(reference || ""))
      throw new Error("Select a valid related record.");
    body[fields[category]] = reference;
  }
  return body;
}
export const canCancel = (group, order) =>
  ["pending", "confirmed"].includes(group?.status) &&
  !order?.payments?.some((p) =>
    ["paid", "partially_refunded", "refunded"].includes(p.status),
  );
export const pagePath = (path, offset = 0, extra = {}) =>
  path +
  "?" +
  new URLSearchParams({ limit: "20", offset: String(offset), ...extra });
