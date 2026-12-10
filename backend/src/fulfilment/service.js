import { AuthError, bad, only, textField } from "../auth/security.js";
import { id } from "../catalogue/service.js";
import { orderError } from "../orders/service.js";
const expected = ["pending", "confirmed", "processing", "ready", "dispatched"];
const next = ["confirmed", "processing", "ready", "dispatched", "delivered"];
export function transitionInput(role, body) {
  only(body, [
    "expectedStatus",
    "status",
    "reason",
    "carrier",
    "trackingReference",
  ]);
  if (!expected.includes(body.expectedStatus) || !next.includes(body.status))
    throw bad("Invalid status");
  if (
    !["buyer", "seller", "admin"].includes(role) ||
    (role === "buyer" && body.status !== "delivered") ||
    (role === "seller" && body.status === "delivered")
  )
    throw new AuthError(403, "FORBIDDEN", "Role cannot perform transition");
  const reason =
    body.reason == null ? null : textField(body.reason, "reason", 500);
  if (role === "admin" && !reason) throw bad("Administrator reason required");
  if (
    body.status !== "dispatched" &&
    ("carrier" in body || "trackingReference" in body)
  )
    throw bad("Shipment details only on dispatch");
  const carrier =
    body.status === "dispatched"
      ? textField(body.carrier, "carrier", 120)
      : null;
  const tracking =
    body.trackingReference == null
      ? null
      : textField(body.trackingReference, "tracking reference", 120);
  return {
    expected: body.expectedStatus,
    status: body.status,
    reason,
    carrier,
    tracking,
  };
}
export function createFulfilmentService(pool, mode) {
  if (!["test", "live"].includes(mode))
    throw new Error("Invalid fulfilment mode");
  async function run(sql, args) {
    try {
      const {
        rows: [r],
      } = await pool.query(sql, args);
      return r.result;
    } catch (e) {
      throw orderError(e);
    }
  }
  return {
    read: (auth, role, group) =>
      run("SELECT marketplace.read_fulfilment($1,$2,$3,$4) AS result", [
        auth.user.id,
        role,
        id(group),
        mode,
      ]),
    change: (auth, role, group, body) => {
      const x = transitionInput(role, body);
      return run(
        "SELECT marketplace.change_fulfilment($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result",
        [
          auth.user.id,
          role,
          id(group),
          mode,
          x.expected,
          x.status,
          x.reason,
          x.carrier,
          x.tracking,
        ],
      );
    },
  };
}
