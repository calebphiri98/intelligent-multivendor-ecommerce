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
