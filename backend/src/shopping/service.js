import { AuthError, bad, only } from "../auth/security.js";
import { id } from "../catalogue/service.js";
export function quantityInput(body) {
  only(body, ["quantity"]);
  if (
    !Number.isSafeInteger(body.quantity) ||
    body.quantity < 1 ||
    body.quantity > 10000
  )
    throw bad("Quantity must be an integer from 1 to 10000");
  return body.quantity;
}
export function consentInput(body) {
  only(body, ["personalizationEnabled"]);
  if (typeof body.personalizationEnabled !== "boolean")
    throw bad("Personalization preference must be a boolean");
  return body.personalizationEnabled;
}
export function shoppingError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Buyer access required");
  if (e.code === "P0002")
    return new AuthError(
      404,
      "SHOPPING_NOT_FOUND",
      "Item or shopping record unavailable",
    );
  if (["23514", "23505", "23503", "40P01", "40001"].includes(e.code))
    return new AuthError(
      409,
      "SHOPPING_CONFLICT",
      "Check availability, stock or shopping limits and retry",
    );
  if (["22023", "22P02", "22003", "23502"].includes(e.code))
    return bad("Invalid shopping input");
  return e;
}
export function createShoppingService(pool) {
  async function query(sql, args) {
    try {
      const {
        rows: [row],
      } = await pool.query(sql, args);
      return row.result;
    } catch (e) {
      throw shoppingError(e);
    }
  }
  const read = (auth, kind) =>
    query("SELECT marketplace.shopping_read($1,$2) AS result", [
      auth.user.id,
      kind,
    ]);
  const write = (auth, action, item = null, quantity = null, consent = null) =>
    query("SELECT marketplace.shopping_write($1,$2,$3,$4,$5) AS result", [
      auth.user.id,
      action,
      item,
      quantity,
      consent,
    ]);
  return {
    cart: (auth) => read(auth, "cart"),
    wishlist: (auth) => read(auth, "wishlist"),
    privacy: (auth) => read(auth, "privacy"),
    setQuantity: (auth, sku, body) =>
      write(auth, "cart_set", id(sku), quantityInput(body)),
    removeCart: (auth, sku) => write(auth, "cart_remove", id(sku)),
    addWishlist: (auth, product) => write(auth, "wishlist_add", id(product)),
    removeWishlist: (auth, product) =>
      write(auth, "wishlist_remove", id(product)),
    setPrivacy: (auth, body) =>
      write(auth, "privacy", null, null, consentInput(body)),
  };
}
