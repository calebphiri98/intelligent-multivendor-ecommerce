import { nextSellerStatus, transitionPayload } from "./seller.js";
import { receiptPayload } from "./account.js";
export const sellerActions = (s) =>
  ({
    pending: ["approve", "reject"],
    approved: ["suspend"],
    suspended: ["reactivate"],
  })[s] || [];
export const productActions = (s) =>
  ({
    pending: ["approve", "reject", "remove"],
    draft: ["remove"],
    rejected: ["remove"],
    published: ["remove"],
  })[s] || [];
export const reviewActions = (s) =>
  ({
    pending: ["published", "hidden"],
    published: ["hidden"],
    hidden: ["published"],
  })[s] || [];
export const supportActions = (s) =>
  ({
    open: ["reviewing", "open"],
    reviewing: ["resolved", "reviewing"],
    resolved: ["reviewing", "closed"],
  })[s] || [];
function text(v, max, required = true) {
  const t = String(v ?? "").trim();
  if ((required && !t) || t.length > max)
    throw new Error(
      "Enter a valid reason or value (maximum " + max + " characters).",
    );
  return t;
}
export function moderationPayload(kind, current, action, reason) {
  const actions =
    kind === "seller"
      ? sellerActions(current)
      : kind === "product"
        ? productActions(current)
        : [];
  if (!actions.includes(action))
    throw new Error(
      "Action not available for this status. Refresh the record.",
    );
  const why = text(
    reason,
    1000,
    ["reject", "suspend", "remove"].includes(action),
  );
  return { action, ...(why ? { reason: why } : {}) };
}
export function reviewModeration(current, status, reason) {
  if (!reviewActions(current).includes(status))
    throw new Error("Invalid review transition.");
  return { expectedStatus: current, status, reason: text(reason, 500) };
}
export function supportUpdate(c, status, priority, reason) {
  if (
    !supportActions(c.status).includes(status) ||
    !["low", "normal", "high", "urgent"].includes(priority) ||
    (status === c.status && priority === c.priority)
  )
    throw new Error("Choose a valid status or change the priority.");
  return {
    expectedStatus: c.status,
    status,
    priority,
    reason: text(reason, 2000),
  };
}
export function categoryCreate(name, slug, parentId) {
  name = text(name, 100);
  if (slug === undefined) return { name, parentId: parentId || null };
  slug = text(slug, 100);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
    throw new Error("Use lowercase letters, digits and hyphens in the slug.");
  return { name, slug, parentId: parentId || null };
}
export function categoryEdit(name, active) {
  if (typeof active !== "boolean") throw new Error("Invalid category status.");
  return { name: text(name, 100), active };
}
export function adminNext(g) {
  return nextSellerStatus(g) || receiptPayload(g)?.status || null;
}
export function adminFulfilment(g, reason, carrier = "", tracking = "") {
  const next = adminNext(g);
  if (!next) throw new Error("No eligible fulfilment transition.");
  return {
    ...(next === "delivered"
      ? receiptPayload(g)
      : transitionPayload(g, carrier, tracking)),
    reason: text(reason, 500),
  };
}

// Cancellation requests are only offered for early, unverified groups. The
// database must still check payment history and external checkout references.
export function adminCancellationAvailable(g) {
  return (
    g?.payment_eligible === false && ["pending", "confirmed"].includes(g.status)
  );
}
export function adminCancellation(g, reason) {
  if (!adminCancellationAvailable(g))
    throw new Error("Cancellation is not available for this order.");
  return { reason: text(reason, 500) };
}
export function adminStatusSteps(g) {
  return g?.fulfillment_method === "collection"
    ? ["pending", "confirmed", "processing", "ready", "delivered"]
    : [
        "pending",
        "confirmed",
        "processing",
        "ready",
        "dispatched",
        "delivered",
      ];
}
export function adminStatusExplanation(g) {
  if (g?.status === "cancelled")
    return "This seller order is cancelled. No further fulfilment updates are allowed.";
  if (g?.status === "delivered")
    return "This seller order is delivered. No further fulfilment updates are allowed.";
  if (g?.payment_eligible !== true)
    return "Awaiting eligible verified payment. Confirming, processing and dispatching are locked until payment verification succeeds in the configured environment.";
  if (!adminStatusChoices(g).length)
    return "No permitted next status. Refresh the order before taking further action.";
  return "Choose the actual order status and provide an audit reason. You can skip intermediate stages that were not recorded.";
}

export function adminStatusChoices(g) {
  if (
    g?.payment_eligible !== true ||
    !["delivery", "collection"].includes(g.fulfillment_method)
  )
    return [];
  const steps = adminStatusSteps(g),
    index = steps.indexOf(g.status);
  return index < 0 ? [] : steps.slice(index + 1);
}
export function adminSelectedFulfilment(
  g,
  status,
  reason,
  carrier = "",
  tracking = "",
) {
  if (!adminStatusChoices(g).includes(status))
    throw new Error("This status cannot be selected for the current order.");
  const body = { expectedStatus: g.status, status, reason: text(reason, 500) };
  if (status === "dispatched") {
    body.carrier = text(carrier, 120);
    const reference = text(tracking, 120, false);
    if (reference) body.trackingReference = reference;
  }
  return body;
}
