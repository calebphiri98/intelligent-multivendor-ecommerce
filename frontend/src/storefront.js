// Presentation-level helpers. All catalogue filtering is performed by the API.
import { catalogueQuery } from "./api.js";
export const SHOP_PAGE_SIZE = 20;
const SORTS = ["newest", "price_asc", "price_desc", "relevance"];
const PRICE = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;
export function priceRange(min = "", max = "") {
  const a = String(min).trim(),
    b = String(max).trim();
  const valid = (v) => !v || (PRICE.test(v) && Number(v) > 0);
  if (!valid(a) || !valid(b))
    return {
      error:
        "Enter positive MWK amounts with up to two decimal places, or leave a field blank.",
    };
  if (a && b && Number(a) > Number(b))
    return { error: "Minimum price cannot exceed maximum price." };
  return { minPrice: a, maxPrice: b, error: "" };
}
export function shopFilters(params) {
  const sort = params.get("sort");
  const offset = Number(params.get("offset") || 0);
  const range = priceRange(
    params.get("minPrice") || "",
    params.get("maxPrice") || "",
  );
  return {
    q: (params.get("q") || "").slice(0, 150).trim(),
    categoryId: params.get("categoryId") || "",
    available: params.get("available") === "true",
    sort: SORTS.includes(sort) ? sort : "newest",
    offset: Number.isSafeInteger(offset)
      ? Math.max(
          0,
          Math.min(
            100000,
            Math.floor(offset / SHOP_PAGE_SIZE) * SHOP_PAGE_SIZE,
          ),
        )
      : 0,
    minPrice: range.error ? "" : range.minPrice,
    maxPrice: range.error ? "" : range.maxPrice,
    rangeError: range.error,
  };
}
export function shopPath(filters) {
  const p = new URLSearchParams(catalogueQuery(filters).split("?")[1]);
  const range = priceRange(filters.minPrice, filters.maxPrice);
  if (range.error) throw new TypeError(range.error);
  if (range.minPrice) p.set("minPrice", range.minPrice);
  if (range.maxPrice) p.set("maxPrice", range.maxPrice);
  return "/products?" + p.toString();
}
export function updateShopParams(params, patch) {
  const next = new URLSearchParams(params);
  Object.entries(patch).forEach(([key, value]) =>
    value ? next.set(key, String(value)) : next.delete(key),
  );
  if (!Object.hasOwn(patch, "offset")) next.delete("offset");
  return next;
}
// A bounded overview sample, independent of active search or filters.
// Only actual image IDs from the same category may be used.
export const OVERVIEW_PATH =
  "/products?sort=newest&limit=60&offset=0&available=true";
export function categoryTiles(categories = [], products = [], limit = 5) {
  const byCategory = new Map();
  for (const p of products)
    if (p?.id && p.image_id && p.category_id && !byCategory.has(p.category_id))
      byCategory.set(p.category_id, p);
  const rows = categories.map((c) => ({
    category: c,
    product: byCategory.get(c.id) || null,
  }));
  // Prioritise categories containing real product photos; never invent categories.
  const photographed = rows.filter((row) => row.product);
  return (photographed.length ? photographed : rows).slice(0, limit);
}
export function heroProducts(items = []) {
  const chosen = [],
    categories = new Set();
  for (const p of items) {
    if (p?.id && p.image_id && !categories.has(p.category_id)) {
      chosen.push(p);
      categories.add(p.category_id);
      if (chosen.length === 3) return chosen;
    }
  }
  for (const p of items)
    if (p?.id && p.image_id && !chosen.some((x) => x.id === p.id)) {
      chosen.push(p);
      if (chosen.length === 3) break;
    }
  return chosen;
}
