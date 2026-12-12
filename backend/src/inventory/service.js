import { AuthError, bad, only, textField } from "../auth/security.js";
import { id, sku } from "../catalogue/service.js";
const quantity = (v, max = 100000000) => {
  if (!Number.isSafeInteger(v) || v < 0 || v > max)
    throw bad("Invalid stock quantity");
  return v;
};
const money = (v) => {
  if (
    typeof v !== "string" ||
    !/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(v) ||
    Number(v) <= 0
  )
    throw bad("Use a positive decimal price string");
  return v;
};
export function adjustment(body) {
  only(body, ["expectedStock", "newStock", "reason"]);
  const expectedStock = quantity(body.expectedStock, 2147483647),
    newStock = quantity(body.newStock);
  if (expectedStock === newStock) throw bad("Stock must change");
  return {
    expectedStock,
    newStock,
    reason: textField(body.reason, "adjustment reason", 500),
  };
}
export function skuEdit(body) {
  only(body, ["label", "price", "salePrice", "active"]);
  if (!Object.keys(body).length) throw bad("Provide SKU fields");
  const out = {};
  if ("label" in body) out.label = textField(body.label, "label", 100);
  if ("price" in body) out.price = money(body.price);
  if ("salePrice" in body)
    out.salePrice = body.salePrice === null ? null : money(body.salePrice);
  if (out.price && out.salePrice && Number(out.salePrice) >= Number(out.price))
    throw bad("Sale price must be lower than price");
  if ("active" in body) {
    if (typeof body.active !== "boolean") throw bad("Invalid active flag");
    out.active = body.active;
  }
  return out;
}
export function paging(query) {
  only(query, ["limit", "offset"]);
  const get = (v, d, min, max) => {
    if (v === undefined) return d;
    if (
      typeof v !== "string" ||
      !/^\d{1,6}$/.test(v) ||
      Number(v) < min ||
      Number(v) > max
    )
      throw bad("Invalid pagination");
    return Number(v);
  };
  return {
    limit: get(query.limit, 20, 1, 100),
    offset: get(query.offset, 0, 0, 100000),
  };
}
export function inventoryError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Inventory operation not permitted");
  if (e.code === "P0002")
    return new AuthError(
      404,
      "INVENTORY_NOT_FOUND",
      "Inventory record not found",
    );
  if (["23514", "23505", "23503", "40P01", "40001"].includes(e.code))
    return new AuthError(
      409,
      "INVENTORY_CONFLICT",
      "Inventory conflict; refresh and check product state or quantity",
    );
  if (["22023", "22P02", "23502", "22003"].includes(e.code))
    return bad("Invalid inventory input");
  return e;
}
async function run(pool, sql, args) {
  try {
    const {
      rows: [r],
    } = await pool.query(sql, args);
    return r.result;
  } catch (e) {
    throw inventoryError(e);
  }
}
const flagged = (k) => ({
  ...k,
  stock_status: !k.active
    ? "inactive"
    : k.stock === 0
      ? "out_of_stock"
      : k.stock <= 5
        ? "low_stock"
        : "in_stock",
});
export function createInventoryService(pool) {
  const read = (auth, pid, kid, admin, limit, offset) =>
    run(
      pool,
      "SELECT marketplace.inventory_read($1,$2,$3,$4,$5,$6) AS result",
      [
        auth.user.id,
        id(pid),
        kid === null ? null : id(kid),
        admin,
        limit,
        offset,
      ],
    );
  const write = async (auth, pid, kid, action, body) =>
    flagged(
      await run(
        pool,
        "SELECT marketplace.manage_inventory($1,$2,$3,$4,$5::jsonb) AS result",
        [
          auth.user.id,
          id(pid),
          kid === null ? null : id(kid),
          action,
          JSON.stringify(body),
        ],
      ),
    );
  return {
    async list(auth, pid, admin = false) {
      const items = (await read(auth, pid, null, admin, 1, 0)).map(flagged);
      return {
        items,
        summary: {
          skuCount: items.length,
          activeSkuCount: items.filter((x) => x.active).length,
          lowStockCount: items.filter((x) => x.stock_status === "low_stock")
            .length,
          outOfStockCount: items.filter(
            (x) => x.stock_status === "out_of_stock",
          ).length,
          availableStock: items
            .filter((x) => x.active)
            .reduce((n, x) => n + x.stock, 0),
        },
      };
    },
    async history(auth, pid, kid, query, admin = false) {
      const { limit, offset } = paging(query);
      const items = await read(auth, pid, kid, admin, limit + 1, offset);
      return {
        items: items.slice(0, limit),
        limit,
        offset,
        hasMore: items.length > limit,
      };
    },
    add: (auth, pid, body) => write(auth, pid, null, "add", sku(body)),
    edit: (auth, pid, kid, body) =>
      write(auth, pid, kid, "edit", skuEdit(body)),
    adjust: (auth, pid, kid, body) =>
      write(auth, pid, kid, "stock", adjustment(body)),
  };
}
