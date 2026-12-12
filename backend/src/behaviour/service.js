import { AuthError, bad, only } from "../auth/security.js";
import { id } from "../catalogue/service.js";
export function interactionInput(body) {
  only(body, ["event", "eventId", "productId", "categoryId", "runId"]);
  const event = body.event;
  if (
    ![
      "view",
      "search",
      "recommendation_impression",
      "recommendation_click",
    ].includes(event)
  )
    throw bad("Unsupported interaction");
  const eventId = id(body.eventId);
  const keys =
    event === "search"
      ? ["categoryId"]
      : event === "view"
        ? ["productId"]
        : ["productId", "runId"];
  only(body, ["event", "eventId", ...keys]);
  for (const k of keys) id(body[k]);
  return {
    event,
    eventId,
    productId: body.productId ?? null,
    categoryId: body.categoryId ?? null,
    runId: body.runId ?? null,
  };
}
export function interactionError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Buyer access required");
  if (e.code === "P0002")
    return new AuthError(
      404,
      "INTERACTION_NOT_FOUND",
      "Interaction target unavailable",
    );
  if (e.code === "23505")
    return new AuthError(409, "INTERACTION_CONFLICT", "Event ID conflict");
  if (["22023", "22P02"].includes(e.code)) return bad("Invalid interaction");
  return e;
}
export function createBehaviourService(pool, mode) {
  if (!["test", "live"].includes(mode))
    throw new Error("Invalid interaction mode");
  return {
    async record(auth, body) {
      if (!auth?.user?.roles?.includes("buyer"))
        throw new AuthError(403, "FORBIDDEN", "Buyer access required");
      const f = interactionInput(body);
      try {
        const {
          rows: [row],
        } = await pool.query(
          "SELECT marketplace.record_interaction($1,$2,$3,$4,$5,$6,$7) AS result",
          [
            auth.user.id,
            mode,
            f.event,
            f.eventId,
            f.productId,
            f.categoryId,
            f.runId,
          ],
        );
        return row.result;
      } catch (e) {
        throw interactionError(e);
      }
    },
  };
}
