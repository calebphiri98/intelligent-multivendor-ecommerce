import { AuthError, bad, only, textField } from "../auth/security.js";
export function categoryProposal(body) {
  only(body, ["name"]);
  return { name: textField(body.name, "category name", 100), parentId: null };
}
export function categoryError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Category operation not permitted");
  if (e.code === "23505")
    return new AuthError(
      409,
      "CATEGORY_DUPLICATE",
      "A matching category already exists. Select it from the list or contact support if inactive.",
    );
  if (["23514", "23503", "40P01", "40001"].includes(e.code))
    return new AuthError(
      409,
      "CATEGORY_CONFLICT",
      "Category changed or is unavailable. Refresh and retry.",
    );
  if (e.code === "54000")
    return new AuthError(
      429,
      "CATEGORY_LIMIT",
      "Category creation limit reached. Try again later.",
    );
  if (["22023", "22P02", "23502"].includes(e.code))
    return bad("Invalid category");
  return e;
}
export function createCategoryRequestService(pool) {
  async function run(sql, args) {
    try {
      const {
        rows: [r],
      } = await pool.query(sql, args);
      return r.result;
    } catch (e) {
      throw categoryError(e);
    }
  }
  return {
    create(auth, body) {
      const p = categoryProposal(body);
      return run(
        "SELECT marketplace.seller_create_category($1,$2,$3) AS result",
        [auth.user.id, p.name, p.parentId],
      );
    },
    async supervise(auth) {
      return {
        items: await run(
          "SELECT marketplace.admin_category_supervision($1) AS result",
          [auth.user.id],
        ),
      };
    },
  };
}
