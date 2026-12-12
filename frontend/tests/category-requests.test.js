import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const seller = readFileSync(
    new URL("../src/SellerPortal.jsx", import.meta.url),
    "utf8",
  ),
  admin = readFileSync(
    new URL("../src/AdminPortal.jsx", import.meta.url),
    "utf8",
  );
test("seller direct creation selects new category without reloading product form", () => {
  assert.match(seller, /a\.run\(\s*["']\/seller\/categories["']/);
  assert.match(seller, /setSelected\(\s*c\.id\s*\)/);
  assert.doesNotMatch(seller, /\/seller\/category-requests/);
});
test("administrator supervises categories without creation or request approval forms", () => {
  assert.match(admin, /\/admin\/category-supervision/);
  assert.doesNotMatch(
    admin,
    /\/admin\/category-requests|a\.run\(\s*["']\/admin\/categories["']\s*,/,
  );
});

test("both seller category forms share a name-only creator", () => {
  const start = seller.indexOf("function CategoryCreator("),
    end = seller.indexOf("function ProductForm(", start);
  assert.ok(start >= 0 && end > start);
  const form = seller.slice(start, end);
  assert.match(
    form,
    /a\.run\(\s*["']\/seller\/categories["']\s*,\s*\{\s*name\s*:\s*f\.name\.trim\(\)\s*,?\s*\}/,
  );
  assert.doesNotMatch(form, /parentId|Parent category/);
  assert.equal((seller.match(/<CategoryCreator\b/g) || []).length, 2);
});
