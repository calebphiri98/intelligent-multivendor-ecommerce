import { AuthError, bad, only } from "../auth/security.js";
import { id } from "../catalogue/service.js";
export function notificationPage(q) {
  only(q, ["limit", "offset", "unread"]);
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
  if (q.unread !== undefined && !["true", "false"].includes(q.unread))
    throw bad("Invalid unread filter");
  return {
    limit: integer(q.limit, 20, 1, 50),
    offset: integer(q.offset, 0, 0, 10000),
    unread: q.unread === "true",
  };
}
export function notificationError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Notification access denied");
  if (e.code === "P0002")
    return new AuthError(
      404,
      "NOTIFICATION_NOT_FOUND",
      "Notification not found",
    );
  if (["22023", "22P02"].includes(e.code))
    return bad("Invalid notification input");
  return e;
}
export function createNotificationService(pool, mode) {
  if (!["test", "live"].includes(mode))
    throw new Error("Invalid notification mode");
  async function run(sql, args) {
    try {
      const {
        rows: [r],
      } = await pool.query(sql, args);
      return r.result;
    } catch (e) {
      throw notificationError(e);
    }
  }
  return {
    async list(auth, q) {
      const p = notificationPage(q);
      const x = await run(
        "SELECT marketplace.notification_read($1,$2,$3,$4,$5) AS result",
        [auth.user.id, mode, p.unread, p.limit + 1, p.offset],
      );
      return {
        ...x,
        items: x.items.slice(0, p.limit),
        limit: p.limit,
        offset: p.offset,
        hasMore: x.items.length > p.limit,
      };
    },
    markRead(auth, nid, body = {}) {
      only(body, []);
      return run(
        "SELECT marketplace.notification_mark_read($1,$2,$3,$4) AS result",
        [auth.user.id, mode, id(nid), false],
      );
    },
    markAllRead(auth, body = {}) {
      only(body, []);
      return run(
        "SELECT marketplace.notification_mark_read($1,$2,$3,$4) AS result",
        [auth.user.id, mode, null, true],
      );
    },
  };
}
