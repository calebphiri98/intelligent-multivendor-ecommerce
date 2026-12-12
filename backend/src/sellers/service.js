import {
  AuthError,
  bad,
  only,
  textField,
  emailField,
} from "../auth/security.js";
const schema = "marketplace";
const fields = {
  businessName: ["business_name", 160, 1],
  description: ["description", 2000, 0],
  district: ["district", 100, 1],
  contactPhone: ["contact_phone", 32, 1],
  contactEmail: ["contact_email", 254, 1],
  locationDetails: ["location_details", 500, 0],
};
const nullable = new Set(["contactPhone", "contactEmail", "locationDetails"]);
const states = ["pending", "approved", "rejected", "suspended"];
const profileColumns =
  "id,user_id,business_name,slug,description,district,contact_phone,contact_email,location_details,logo_object_key,banner_object_key,status,reviewed_by,reviewed_at,review_note,created_at,updated_at";
const publicColumns =
  "s.id,s.business_name,s.slug,s.description,s.district,s.location_details,s.logo_object_key,s.banner_object_key";
export function profilePatch(body) {
  only(body, Object.keys(fields));
  if (!Object.keys(body).length) throw bad("Provide a profile field");
  return Object.fromEntries(
    Object.entries(body).map(([key, value]) => {
      const [column, max, min] = fields[key];
      return [
        column,
        value === null && nullable.has(key)
          ? null
          : key === "contactEmail"
            ? emailField(value)
            : textField(value, key, max, min),
      ];
    }),
  );
}
export function sellerId(id) {
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    throw bad("Invalid seller ID");
  return id;
}
export function pageQuery(query, admin = false) {
  only(
    query,
    admin ? ["limit", "offset", "q", "status"] : ["limit", "offset", "q"],
  );
  const int = (x, defaultValue, max, min) => {
    if (x === undefined) return defaultValue;
    if (
      typeof x !== "string" ||
      !/^\d{1,9}$/.test(x) ||
      Number(x) > max ||
      Number(x) < min
    )
      throw bad("Invalid pagination");
    return Number(x);
  };
  const q = query.q === undefined ? "" : textField(query.q, "search", 100, 0);
  const status = query.status ?? null;
  if (status !== null && !states.includes(status)) throw bad("Invalid status");
  return {
    limit: int(query.limit, 20, 100, 1),
    offset: int(query.offset, 0, 100000, 0),
    q,
    status,
  };
}
export function transitionInput(body) {
  only(body, ["action", "reason"]);
  const action = body.action;
  if (!["approve", "reject", "suspend", "reactivate"].includes(action))
    throw bad("Invalid action");
  const reason =
    body.reason == null ? null : textField(body.reason, "reason", 1000);
  if (["reject", "suspend"].includes(action) && !reason)
    throw bad("Reason required");
  return { action, reason };
}
function notFound() {
  return new AuthError(404, "SELLER_NOT_FOUND", "Seller not found");
}
async function controlled(pool, sql, params) {
  try {
    const {
      rows: [r],
    } = await pool.query(sql, params);
    return r.result;
  } catch (e) {
    if (e.code === "42501")
      throw new AuthError(403, "FORBIDDEN", "Seller operation not permitted");
    if (e.code === "P0002") throw notFound();
    if (e.code === "23514")
      throw new AuthError(
        409,
        "SELLER_STATE_CONFLICT",
        "Seller status does not permit this action",
      );
    if (e.code === "22023") throw bad("Invalid seller operation");
    throw e;
  }
}
function page(rows, { limit, offset }) {
  return {
    items: rows.slice(0, limit),
    limit,
    offset,
    hasMore: rows.length > limit,
  };
}
export function createSellerService(pool) {
  return {
    async own(auth) {
      const {
        rows: [seller],
      } = await pool.query(
        `SELECT ${profileColumns} FROM ${schema}.seller_profiles WHERE user_id=$1`,
        [auth.user.id],
      );
      if (!seller) throw notFound();
      return seller;
    },
    async update(auth, body) {
      return controlled(
        pool,
        `SELECT ${schema}.update_own_seller($1,$2::jsonb) AS result`,
        [auth.user.id, JSON.stringify(profilePatch(body))],
      );
    },
    async resubmit(auth) {
      if (!auth.user.seller_id) throw notFound();
      return controlled(
        pool,
        `SELECT ${schema}.transition_seller($1,$2,'resubmit',NULL) AS result`,
        [auth.user.id, auth.user.seller_id],
      );
    },
    async dashboard(auth) {
      return controlled(
        pool,
        `SELECT ${schema}.seller_dashboard($1) AS result`,
        [auth.user.id],
      );
    },
    async listPublic(query) {
      const p = pageQuery(query);
      const { rows } = await pool.query(
        `SELECT ${publicColumns} FROM ${schema}.seller_profiles s JOIN ${schema}.users u ON u.id=s.user_id WHERE s.status='approved' AND u.status='active' AND strpos(lower(s.business_name||' '||s.district),lower($1))>0 ORDER BY s.created_at DESC,s.id DESC LIMIT $2 OFFSET $3`,
        [p.q, p.limit + 1, p.offset],
      );
      return page(rows, p);
    },
    async publicBySlug(slug) {
      slug = textField(slug, "slug", 160);
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw bad("Invalid slug");
      const {
        rows: [seller],
      } = await pool.query(
        `SELECT ${publicColumns} FROM ${schema}.seller_profiles s JOIN ${schema}.users u ON u.id=s.user_id WHERE s.slug=$1 AND s.status='approved' AND u.status='active'`,
        [slug],
      );
      if (!seller) throw notFound();
      return seller;
    },
    async listAdmin(query) {
      const p = pageQuery(query, true);
      const { rows } = await pool.query(
        `SELECT ${profileColumns} FROM ${schema}.seller_profiles WHERE ($1::text IS NULL OR status::text=$1) AND strpos(lower(business_name||' '||district),lower($2))>0 ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
        [p.status, p.q, p.limit + 1, p.offset],
      );
      return page(rows, p);
    },
    async getAdmin(id) {
      const {
        rows: [seller],
      } = await pool.query(
        `SELECT ${profileColumns} FROM ${schema}.seller_profiles WHERE id=$1`,
        [sellerId(id)],
      );
      if (!seller) throw notFound();
      return seller;
    },
    async transition(auth, id, body) {
      const { action, reason } = transitionInput(body);
      return controlled(
        pool,
        `SELECT ${schema}.transition_seller($1,$2,$3,$4) AS result`,
        [auth.user.id, sellerId(id), action, reason],
      );
    },
  };
}
