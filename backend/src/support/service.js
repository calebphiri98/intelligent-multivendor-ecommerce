import { AuthError, bad, only, textField } from "../auth/security.js";
import { id } from "../catalogue/service.js";
const statuses = ["open", "reviewing", "resolved", "closed"];
const priorities = ["low", "normal", "high", "urgent"];
export function caseInput(b) {
  only(b, [
    "category",
    "subject",
    "description",
    "productId",
    "sellerId",
    "sellerOrderId",
  ]);
  const category = b.category;
  const field = {
    general: null,
    product: "productId",
    seller: "sellerId",
    payment: "sellerOrderId",
    delivery: "sellerOrderId",
    order: "sellerOrderId",
  };
  if (typeof category !== "string" || !Object.hasOwn(field, category))
    throw bad("Invalid case category");
  const refs = ["productId", "sellerId", "sellerOrderId"];
  if (refs.some((k) => k !== field[category] && b[k] != null))
    throw bad("Invalid case reference");
  return {
    category,
    subject: textField(b.subject, "subject", 160),
    description: textField(b.description, "description", 4000),
    productId: field[category] === "productId" ? id(b.productId) : null,
    sellerId: field[category] === "sellerId" ? id(b.sellerId) : null,
    sellerOrderId:
      field[category] === "sellerOrderId" ? id(b.sellerOrderId) : null,
  };
}
export function messageInput(b) {
  only(b, ["body"]);
  return textField(b.body, "message", 4000);
}
export function statusInput(b) {
  only(b, ["expectedStatus", "status", "priority", "reason"]);
  if (
    !statuses.includes(b.expectedStatus) ||
    !statuses.includes(b.status) ||
    (b.priority !== undefined && !priorities.includes(b.priority))
  )
    throw bad("Invalid status or priority");
  return {
    expected: b.expectedStatus,
    status: b.status,
    priority: b.priority ?? null,
    reason: textField(b.reason, "reason", 2000),
  };
}
export function supportPage(q, filter = true) {
  only(q, filter ? ["limit", "offset", "status"] : ["limit", "offset"]);
  const integer = (v, d, min, max) => {
    if (v === undefined) return d;
    if (
      typeof v !== "string" ||
      !/^\d{1,5}$/.test(v) ||
      Number(v) < min ||
      Number(v) > max
    )
      throw bad("Invalid pagination");
    return Number(v);
  };
  const status = q.status ?? null;
  if (status !== null && !statuses.includes(status))
    throw bad("Invalid status");
  return {
    limit: integer(q.limit, 20, 1, 50),
    offset: integer(q.offset, 0, 0, 10000),
    status,
  };
}
export function supportError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Support access denied");
  if (e.code === "P0002")
    return new AuthError(
      404,
      "SUPPORT_NOT_FOUND",
      "Case or referenced record not found",
    );
  if (["23514", "23505", "23503", "40001", "40P01"].includes(e.code))
    return new AuthError(
      409,
      "SUPPORT_CONFLICT",
      "Case state has changed or operation is not allowed",
    );
  if (["22023", "22P02", "23502"].includes(e.code))
    return bad("Invalid support input");
  return e;
}
export function createSupportService(pool, mode) {
  if (!["test", "live"].includes(mode)) throw new Error("Invalid support mode");
  async function run(sql, args) {
    try {
      const {
        rows: [r],
      } = await pool.query(sql, args);
      return r.result;
    } catch (e) {
      throw supportError(e);
    }
  }
  function page(items, p) {
    return {
      items: items.slice(0, p.limit),
      limit: p.limit,
      offset: p.offset,
      hasMore: items.length > p.limit,
    };
  }
  return {
    open(a, b) {
      const x = caseInput(b);
      return run(
        "SELECT marketplace.support_open($1,$2,$3,$4,$5,$6,$7,$8) AS result",
        [
          a.user.id,
          mode,
          x.category,
          x.subject,
          x.description,
          x.productId,
          x.sellerId,
          x.sellerOrderId,
        ],
      );
    },
    async list(a, q) {
      const p = supportPage(q);
      return page(
        await run(
          "SELECT marketplace.support_read($1,$2,NULL,$3,$4,$5) AS result",
          [a.user.id, mode, p.status, p.limit + 1, p.offset],
        ),
        p,
      );
    },
    detail(a, cid) {
      return run(
        "SELECT marketplace.support_read($1,$2,$3,NULL,1,0) AS result",
        [a.user.id, mode, id(cid)],
      );
    },
    async messages(a, cid, q) {
      const p = supportPage(q, false);
      return page(
        await run(
          "SELECT marketplace.support_messages_read($1,$2,$3,$4,$5) AS result",
          [a.user.id, mode, id(cid), p.limit + 1, p.offset],
        ),
        p,
      );
    },
    reply(a, cid, b) {
      return run("SELECT marketplace.support_reply($1,$2,$3,$4) AS result", [
        a.user.id,
        mode,
        id(cid),
        messageInput(b),
      ]);
    },
    update(a, cid, b) {
      const x = statusInput(b);
      return run(
        "SELECT marketplace.support_update($1,$2,$3,$4,$5,$6,$7) AS result",
        [a.user.id, mode, id(cid), x.expected, x.status, x.priority, x.reason],
      );
    },
  };
}
