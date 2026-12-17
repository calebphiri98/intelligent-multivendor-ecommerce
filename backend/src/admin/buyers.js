import { Router } from "express";
import {
  AuthError,
  bad,
  emailField,
  only,
  textField,
} from "../auth/security.js";
import { requireAuth, requireRole } from "../auth/routes.js";
import { id } from "../catalogue/service.js";

function administrator(auth) {
  if (!auth?.user?.roles?.includes("admin"))
    throw new AuthError(403, "FORBIDDEN", "Administrator access required");
  return auth.user.id;
}

export function createBuyerAdmin(pool) {
  return {
    async lookup(auth, body) {
      const actor = administrator(auth);
      only(body, ["email"]);
      const { rows } = await pool.query(
        `SELECT u.id, u.full_name AS name, u.email, u.status, to_jsonb(u.updated_at) AS version
         FROM marketplace.users u JOIN marketplace.buyer_profiles b ON b.user_id=u.id
         WHERE u.email=$1 AND u.id<>$2 AND NOT EXISTS (
           SELECT 1 FROM marketplace.user_roles r WHERE r.user_id=u.id AND r.role_code<>'buyer'
         )`,
        [emailField(body.email), actor],
      );
      return { buyer: rows[0] ?? null };
    },
    async access(auth, target, body) {
      const actor = administrator(auth);
      only(body, ["action", "reason", "version"]);
      const buyer = id(target);
      if (
        buyer.toLowerCase() === actor.toLowerCase() ||
        !["suspend", "reactivate"].includes(body.action)
      )
        throw bad("Invalid buyer decision");
      const reason = textField(body.reason, "decision reason", 500, 5);
      const version = textField(body.version, "account version", 48);
      if (
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(
          version,
        ) ||
        !Number.isFinite(Date.parse(version))
      )
        throw bad("Invalid account version");
      try {
        const { rows } = await pool.query(
          "SELECT marketplace.admin_buyer_access($1,$2,$3,$4,$5) AS result",
          [actor, buyer, body.action, reason, version],
        );
        return rows[0].result;
      } catch (e) {
        if (e.code === "42501")
          throw new AuthError(
            403,
            "FORBIDDEN",
            "Administrator access required",
          );
        if (["23514", "P0002", "40001", "40P01"].includes(e.code))
          throw new AuthError(
            409,
            "BUYER_CHANGED",
            "Look up the buyer again before changing access.",
          );
        if (["22023", "22007", "22008"].includes(e.code))
          throw bad("Invalid buyer decision");
        throw e;
      }
    },
  };
}

export function buyerAdminRouter(auth, service) {
  const router = Router();
  router.use(requireAuth(auth), requireRole("admin"));
  // Keep buyer email out of URLs, browser history and access logs.
  router.post("/lookup", async (req, res) =>
    res.json(await service.lookup(req.auth, req.body)),
  );
  router.post("/:id/access", async (req, res) =>
    res.json(await service.access(req.auth, req.params.id, req.body)),
  );
  return router;
}
