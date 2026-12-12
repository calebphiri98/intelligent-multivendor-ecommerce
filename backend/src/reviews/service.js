import { AuthError, bad, only, textField } from "../auth/security.js";
import { id } from "../catalogue/service.js";
export function reviewInput(b) {
  only(b, ["rating", "body"]);
  if (!Number.isInteger(b.rating) || b.rating < 1 || b.rating > 5)
    throw bad("Rating must be an integer from 1 to 5");
  return {
    rating: b.rating,
    body: b.body == null ? null : textField(b.body, "review", 4000, 0),
  };
}
export function moderationInput(b) {
  only(b, ["expectedStatus", "status", "reason"]);
  if (
    !["pending", "published", "hidden"].includes(b.expectedStatus) ||
    !["published", "hidden"].includes(b.status) ||
    b.status === b.expectedStatus
  )
    throw bad("Invalid review status");
  return {
    expected: b.expectedStatus,
    status: b.status,
    reason: textField(b.reason, "reason", 500),
  };
}
export function reviewPage(q, admin = false) {
  only(q, admin ? ["limit", "offset", "status"] : ["limit", "offset"]);
  function integer(v, d, min, max) {
    if (v === undefined) return d;
    if (
      typeof v !== "string" ||
      !/^\d{1,5}$/.test(v) ||
      Number(v) < min ||
      Number(v) > max
    )
      throw bad("Invalid pagination");
    return Number(v);
  }
  const status = q.status ?? null;
  if (status !== null && !["pending", "published", "hidden"].includes(status))
    throw bad("Invalid review status");
  return {
    limit: integer(q.limit, 20, 1, 50),
    offset: integer(q.offset, 0, 0, 10000),
    status,
  };
}
export function reviewError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Review access denied");
  if (e.code === "P0002")
    return new AuthError(
      404,
      "REVIEW_NOT_FOUND",
      "Review or purchase not found",
    );
  if (["23505", "23514", "23503", "40001", "40P01"].includes(e.code))
    return new AuthError(
      409,
      "REVIEW_CONFLICT",
      "Review already exists, is not eligible, or has changed",
    );
  if (["22023", "22P02", "23502"].includes(e.code))
    return bad("Invalid review input");
  return e;
}
export function createReviewService(pool, mode) {
  if (!["test", "live"].includes(mode)) throw new Error("Invalid review mode");
  async function run(sql, args) {
    try {
      const {
        rows: [r],
      } = await pool.query(sql, args);
      return r.result;
    } catch (e) {
      throw reviewError(e);
    }
  }
  async function read(a, role, pid, q) {
    const p = reviewPage(q, role === "admin");
    const x = await run(
      "SELECT marketplace.review_read($1,$2,$3,$4,$5,$6,$7) AS result",
      [
        a?.user.id ?? null,
        role,
        mode,
        pid === null ? null : id(pid),
        p.status,
        p.limit + 1,
        p.offset,
      ],
    );
    return {
      ...x,
      items: x.items.slice(0, p.limit),
      limit: p.limit,
      offset: p.offset,
      hasMore: x.items.length > p.limit,
    };
  }
  return {
    publicList: (pid, q) => read(null, "public", pid, q),
    buyerList: (a, q) => read(a, "buyer", null, q),
    adminList: (a, q) => read(a, "admin", null, q),
    write: (a, item, b, edit = false) => {
      const x = reviewInput(b);
      return run(
        "SELECT marketplace.review_write($1,$2,$3,$4,$5,$6) AS result",
        [a.user.id, mode, id(item), x.rating, x.body, edit],
      );
    },
    moderate: (a, rid, b) => {
      const x = moderationInput(b);
      return run(
        "SELECT marketplace.review_moderate($1,$2,$3,$4,$5,$6) AS result",
        [a.user.id, mode, id(rid), x.expected, x.status, x.reason],
      );
    },
  };
}
