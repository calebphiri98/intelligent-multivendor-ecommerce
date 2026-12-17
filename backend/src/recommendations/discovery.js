import { AuthError } from "../auth/security.js";
import { MINIMUMS } from "./readiness.js";

export async function readinessForAdmin(pool, auth, mode) {
  if (!auth?.user?.roles?.includes("admin"))
    throw new AuthError(403, "FORBIDDEN", "Administrator access required");
  const { rows } = await pool.query(
    "SELECT marketplace.recommendation_readiness($1,$2,$3) AS summary",
    [auth.user.id, mode, MINIMUMS.distinctProductsPerBuyer],
  );
  const s = rows[0]?.summary;
  if (
    ![
      "buyersWithViews",
      "eligibleBuyers",
      "sharedProducts",
      "distinctPairs",
    ].every((key) => Number.isSafeInteger(s?.[key]) && s[key] >= 0) ||
    s.eligibleBuyers > s.buyersWithViews ||
    !Number.isFinite(Date.parse(s.asOf))
  )
    throw new Error("Unexpected readiness summary");
  return {
    mode,
    asOf: s.asOf,
    buyersWithViews: s.buyersWithViews,
    eligibleBuyers: s.eligibleBuyers,
    sharedProducts: s.sharedProducts,
    distinctPairs: s.distinctPairs,
    minimums: MINIMUMS,
    ready:
      s.eligibleBuyers >= MINIMUMS.buyers &&
      s.sharedProducts >= MINIMUMS.sharedProducts &&
      s.distinctPairs >= MINIMUMS.distinctPairs,
  };
}

// Use popular items only for the fallback. No run IDs or history are sent with these cards.
export async function popularFallback(
  pool,
  actor,
  mode,
  rows,
  interests,
  recent,
  card,
  trainingSeen,
) {
  try {
    const result = await pool.query(
      "SELECT marketplace.recommendation_popular($1,$2) AS ids",
      [actor, mode],
    );
    const ids = result.rows[0]?.ids;
    if (!Array.isArray(ids) || ids.length > 100 || !ids.length) return recent;
    const seen = new Set(
      interests?.enabled === true
        ? interests.events
            ?.filter((e) => e.event_type === "view")
            .map((e) => e.product_id)
        : [],
    );
    const stock = new Map(
      rows
        .filter(
          (p) => p.in_stock && !seen.has(p.id) && !trainingSeen?.has(p.id),
        )
        .map((p) => [p.id, p]),
    );
    const items = [...new Set(ids)]
      .filter((id) => stock.has(id))
      .slice(0, 8)
      .map((id) => card(stock.get(id)));
    return items.length ? { method: "popularity", items } : recent;
  } catch (error) {
    if (error?.code === "42501")
      throw new AuthError(403, "FORBIDDEN", "Buyer access required");
    // A failed aggregate lookup or a rolling deployment must not break shopping.
    return recent;
  }
}
