import { readCatalogue } from "./content-model.js";
// Initial development heuristic, not a validated threshold for ALS quality.
export const MINIMUMS = Object.freeze({
  buyers: 20,
  distinctProductsPerBuyer: 5,
  sharedProducts: 20,
  distinctPairs: 100,
});
export function collaborativeReadiness(snapshot, mode = "test") {
  const catalogue = readCatalogue(snapshot, mode);
  const known = new Set(catalogue.map((p) => p.product_id));
  const byBuyer = new Map();
  for (const event of snapshot.data.interactions) {
    if (
      event.event_type !== "view" ||
      !known.has(event.product_id) ||
      typeof event.buyer_id !== "string" ||
      !event.buyer_id
    )
      continue;
    if (!byBuyer.has(event.buyer_id)) byBuyer.set(event.buyer_id, new Set());
    byBuyer.get(event.buyer_id).add(event.product_id);
  }
  const eligible = [...byBuyer.values()].filter(
    (set) => set.size >= MINIMUMS.distinctProductsPerBuyer,
  );
  const itemCounts = new Map();
  let pairs = 0;
  for (const set of eligible)
    for (const id of set) {
      pairs++;
      itemCounts.set(id, (itemCounts.get(id) ?? 0) + 1);
    }
  const sharedProducts = [...itemCounts.values()].filter((n) => n >= 2).length;
  return {
    mode,
    buyersWithViews: byBuyer.size,
    eligibleBuyers: eligible.length,
    sharedProducts,
    distinctPairs: pairs,
    minimums: MINIMUMS,
    ready:
      eligible.length >= MINIMUMS.buyers &&
      sharedProducts >= MINIMUMS.sharedProducts &&
      pairs >= MINIMUMS.distinctPairs,
  };
}
