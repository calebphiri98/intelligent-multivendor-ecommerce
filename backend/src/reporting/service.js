import { AuthError, bad, only } from "../auth/security.js";
const DAY = 86400000;
function dateValue(v) {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    v < "2000-01-01" ||
    v > "2100-12-31"
  )
    throw bad("Invalid report date");
  const n = Date.parse(v + "T00:00:00Z");
  if (!Number.isFinite(n) || new Date(n).toISOString().slice(0, 10) !== v)
    throw bad("Invalid report date");
  return n;
}
export function reportFilters(q, now = new Date()) {
  only(q, ["from", "to", "bucket", "lowStock"]);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Blantyre",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (k) => today.find((p) => p.type === k).value;
  const local = `${part("year")}-${part("month")}-${part("day")}`;
  const to = q.to === undefined ? local : q.to;
  const end = dateValue(to);
  const from =
    q.from === undefined
      ? new Date(end - 29 * DAY).toISOString().slice(0, 10)
      : q.from;
  const start = dateValue(from);
  const bucket = q.bucket === undefined ? "day" : q.bucket;
  if (
    !["day", "week", "month", "year"].includes(bucket) ||
    start > end ||
    end - start > 1826 * DAY ||
    (bucket === "day" && end - start > 365 * DAY)
  )
    throw bad("Invalid report range or bucket");
  const lowStock = q.lowStock === undefined ? "5" : q.lowStock;
  if (
    typeof lowStock !== "string" ||
    !/^\d{1,4}$/.test(lowStock) ||
    Number(lowStock) > 1000
  )
    throw bad("Invalid low-stock threshold");
  return { from, to, bucket, lowStock: Number(lowStock) };
}
export function reportingError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Report access denied");
  if (["22023", "22007", "22008", "22P02"].includes(e.code))
    return bad("Invalid report filters");
  return e;
}
export function createReportingService(pool, mode) {
  if (!["test", "live"].includes(mode))
    throw new Error("Invalid reporting mode");
  return {
    async summary(auth, role, q) {
      if (
        !["admin", "seller"].includes(role) ||
        !auth?.user?.roles?.includes(role)
      )
        throw new AuthError(403, "FORBIDDEN", "Report access denied");
      const f = reportFilters(q);
      try {
        const {
          rows: [row],
        } = await pool.query(
          "SELECT marketplace.reporting_summary($1,$2,$3,$4::date,$5::date,$6,$7) AS result",
          [auth.user.id, role, mode, f.from, f.to, f.bucket, f.lowStock],
        );
        return row.result;
      } catch (e) {
        throw reportingError(e);
      }
    },
  };
}
