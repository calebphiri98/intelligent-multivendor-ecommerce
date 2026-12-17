import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  priceRange,
  shopFilters,
  shopPath,
  updateShopParams,
  categoryTiles,
  heroProducts,
  SHOP_PAGE_SIZE,
  OVERVIEW_PATH,
} from "../src/storefront.js";
test("price range accepts only backend-compatible positive decimal strings", () => {
  assert.deepEqual(priceRange(" 1000.25 ", "30000"), {
    minPrice: "1000.25",
    maxPrice: "30000",
    error: "",
  });
  assert.equal(priceRange("", "").error, "");
  for (const v of [
    "0",
    "-1",
    "1e4",
    "1.234",
    "1,000",
    "012",
    "1000000000000",
    "Infinity",
  ])
    assert.ok(priceRange(v, "").error, v);
  assert.ok(priceRange("100", "99").error);
});
test("shop sends all filters to existing catalogue endpoint and keeps twenty-item pagination", () => {
  const f = shopFilters(
    new URLSearchParams(
      "q=shoe+%26+bag&categoryId=cat&sort=price_asc&available=true&minPrice=5000&maxPrice=100000&offset=20",
    ),
  );
  const p = new URL("https://example.invalid" + shopPath(f));
  assert.equal(p.pathname, "/products");
  assert.equal(p.searchParams.get("q"), "shoe & bag");
  for (const [k, v] of Object.entries({
    categoryId: "cat",
    sort: "price_asc",
    available: "true",
    minPrice: "5000",
    maxPrice: "100000",
    offset: "20",
    limit: String(SHOP_PAGE_SIZE),
  }))
    assert.equal(p.searchParams.get(k), v);
  assert.equal(p.searchParams.has("buyerId"), false);
});
test("invalid URL price and sort are handled, offset bounded and aligned", () => {
  const f = shopFilters(
    new URLSearchParams("minPrice=100&maxPrice=20&sort=wrong&offset=27"),
  );
  assert.ok(f.rangeError);
  assert.equal(f.minPrice, "");
  assert.equal(f.maxPrice, "");
  assert.equal(f.sort, "newest");
  assert.equal(f.offset, 20);
  assert.doesNotMatch(shopPath(f), /minPrice|maxPrice/);
  assert.equal(
    shopFilters(new URLSearchParams("offset=100001")).offset,
    100000,
  );
  assert.equal(shopFilters(new URLSearchParams("offset=3.5")).offset, 0);
});
test("changing filters resets pagination without losing other active filters", () => {
  const p = new URLSearchParams("q=bag&offset=40&available=true");
  const updated = updateShopParams(p, { categoryId: "c" });
  assert.equal(updated.get("categoryId"), "c");
  assert.equal(updated.get("q"), "bag");
  assert.equal(updated.get("available"), "true");
  assert.ok(!updated.has("offset"));
  assert.equal(p.get("offset"), "40");
  assert.equal(updateShopParams(updated, { offset: 20 }).get("offset"), "20");
  assert.ok(!updateShopParams(updated, { available: "" }).has("available"));
});
test("category tiles use matching real image IDs and do not invent categories or photos", () => {
  const cats = [
    { id: "a", name: "Shoes" },
    { id: "b", name: "Home" },
    { id: "c", name: "Clothes" },
  ];
  const products = [
    { id: "1", category_id: "b", image_id: "img1" },
    { id: "2", category_id: "a" },
    { id: "3", category_id: "x", image_id: "img2" },
  ];
  assert.deepEqual(categoryTiles(cats, products), [
    { category: cats[1], product: products[0] },
  ]);
  assert.deepEqual(categoryTiles(cats, [], 1), [
    { category: cats[0], product: null },
  ]);
  assert.match(OVERVIEW_PATH, /limit=60/);
});
test("hero selects a bounded set of distinct products, preferring different categories", () => {
  const items = [
    { id: "1", category_id: "a", image_id: "x" },
    { id: "2", category_id: "a", image_id: "y" },
    { id: "3", category_id: "b", image_id: "z" },
    { id: "4", category_id: "c", image_id: "v" },
    { id: "5", category_id: "d" },
  ];
  assert.deepEqual(
    heroProducts(items).map((p) => p.id),
    ["1", "3", "4"],
  );
  assert.deepEqual(heroProducts([]), []);
  assert.deepEqual(
    heroProducts(items.slice(0, 2)).map((p) => p.id),
    ["1", "2"],
  );
});
test("storefront retains existing recommendation and consent-aware browsing integration", () => {
  const source = readFileSync(
    new URL("../src/Storefront.jsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /<Recommendations\s*\/>/);
  assert.match(source, /<ShoppingLinks\s*\/>/);
  assert.match(
    source,
    /useBehaviourEvent\(\s*["']search["'],\s*f\.categoryId,/,
  );
  assert.match(source, /data\.path === path/);
  assert.match(source, /imagePath\(p\.id, p\.image_id\)/);
});
