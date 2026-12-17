import { readinessForAdmin, popularFallback } from "./discovery.js";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { recommendationMode } from "./mode.js";
import { loadALS, collaborativeScores, ALS_CONFIG } from "./als-model.js";
import { fitContentModel, cosine, similarProducts } from "./content-model.js";
import { AuthError, bad } from "../auth/security.js";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 2000;
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const catalogueSQL = `SELECT p.id,p.category_id,c.name AS category_name,p.name,p.brand,p.description,p.business_name,p.min_price::text AS min_price,p.available_stock,p.created_at,(p.available_stock>0) AS in_stock,
 (SELECT i.id FROM marketplace.public_catalogue_images i WHERE i.product_id=p.id ORDER BY i.position LIMIT 1) AS image_id
 FROM marketplace.public_catalogue_products p JOIN marketplace.categories c ON c.id=p.category_id ORDER BY p.created_at DESC,p.id LIMIT $1`;
const projection = (r) => ({
  product_id: r.id,
  category_id: r.category_id,
  category_name: r.category_name,
  name: r.name,
  brand: r.brand,
  description: r.description,
  in_stock: r.in_stock,
});
const card = (r) => ({
  id: r.id,
  name: r.name,
  business_name: r.business_name,
  min_price: r.min_price,
  available_stock: r.available_stock,
  image_id: r.image_id,
});
export function rankBuyer(
  rows,
  model,
  interests,
  limit = 8,
  collaborative = null,
  includeScores = false,
) {
  const byId = new Map(model.products.map((p) => [p.product_id, p]));
  const categoryScores = new Map(),
    viewed = new Map();
  if (interests?.enabled === true && Array.isArray(interests.events)) {
    // Use the buyer's latest observed timestamp so offline replay cannot see future events.
    const history = interests.events.slice(0, 200);
    const latest = Math.max(
      ...history.map((e) => Date.parse(e.occurred_at)).filter(Number.isFinite),
    );
    for (const event of history) {
      const time = Date.parse(event.occurred_at);
      const weight = Number.isFinite(time)
        ? 2 ** -Math.min(12, (latest - time) / (30 * 86400000))
        : 1;
      if (event.event_type === "view" && byId.has(event.product_id))
        viewed.set(
          event.product_id,
          (viewed.get(event.product_id) ?? 0) + weight,
        );
      if (event.event_type === "search" && event.category_id)
        categoryScores.set(
          event.category_id,
          (categoryScores.get(event.category_id) ?? 0) + weight,
        );
    }
  }
  const signal =
    interests?.enabled === true && viewed.size ? collaborative : null;
  const eligible = rows.filter(
    (r) => r.in_stock && !viewed.has(r.id) && !signal?.seen.has(r.id),
  );
  const fallback = () => ({
    method: "recent",
    items: eligible.slice(0, limit).map(card),
  });
  if (!viewed.size && !categoryScores.size) return fallback();
  const profile = new Map();
  for (const [id, n] of viewed) {
    for (const [index, value] of byId.get(id).vector)
      profile.set(index, (profile.get(index) ?? 0) + Math.log1p(n) * value);
  }
  const norm = Math.sqrt([...profile.values()].reduce((s, x) => s + x * x, 0));
  const vector = norm
    ? [...profile].sort((a, b) => a[0] - b[0]).map(([i, v]) => [i, v / norm])
    : [];
  const maxCategory = Math.max(1, ...categoryScores.values());
  const weights = norm ? (categoryScores.size ? [0.8, 0.2] : [1, 0]) : [0, 1];
  const ranked = eligible.map((r) => ({
    r,
    score:
      weights[0] * (norm ? cosine(vector, byId.get(r.id).vector) : 0) +
      weights[1] * ((categoryScores.get(r.category_id) ?? 0) / maxCategory),
  }));
  let method = "content";
  if (signal) {
    const known = ranked
      .map((x) => signal.scores.get(x.r.id))
      .filter(Number.isFinite);
    const low = Math.min(...known),
      high = Math.max(...known);
    if (known.length >= 2 && high - low > 1e-10) {
      const minContent = Math.min(...ranked.map((x) => x.score)),
        maxContent = Math.max(...ranked.map((x) => x.score));
      const hasContent = maxContent - minContent > 1e-10;
      for (const x of ranked) {
        const a = signal.scores.get(x.r.id),
          c = hasContent
            ? (x.score - minContent) / (maxContent - minContent)
            : 0;
        // New products have no ALS score: retain their content score instead of inventing factors.
        x.score = Number.isFinite(a)
          ? hasContent
            ? (0.5 * (a - low)) / (high - low) + 0.5 * c
            : (a - low) / (high - low)
          : c;
      }
      method = hasContent ? "hybrid" : "collaborative";
    }
  }
  const sorted = ranked
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || order(a.r.id, b.r.id));
  if (!sorted.length) return fallback();
  const chosen = sorted.slice(0, limit);
  return {
    method,
    items: chosen.map((x) => card(x.r)),
    ...(includeScores
      ? {
          rankedScores: chosen.map((x) => ({
            product_id: x.r.id,
            score: Math.min(1, Math.max(0, x.score)),
          })),
        }
      : {}),
  };
}
export function createRecommendationService(
  pool,
  { mode = "test", loadCollaborative } = {},
) {
  recommendationMode(mode);
  if (mode === "live" && typeof loadCollaborative !== "function")
    throw new Error("Explicit live model loader required");
  loadCollaborative ??= () => loadALS(join(homedir(), ".marketplace-ai"));
  let cached;
  async function catalogue() {
    const { rows } = await pool.query(catalogueSQL, [LIMIT + 1]);
    // Never silently use a truncated training catalogue.
    if (rows.length > LIMIT)
      throw new AuthError(
        503,
        "RECOMMENDATIONS_UNAVAILABLE",
        "Recommendation catalogue limit reached",
      );
    const features = rows
      .map(projection)
      .sort((a, b) => order(a.product_id, b.product_id));
    const key = createHash("sha256")
      .update(JSON.stringify(features))
      .digest("hex");
    if (cached?.key !== key) cached = { key, model: fitContentModel(features) };
    return { rows, model: cached.model, key };
  }
  return {
    async related(productId) {
      if (typeof productId !== "string" || !UUID.test(productId))
        throw bad("Invalid product identifier");
      const { rows, model } = await catalogue();
      const id = productId.toLowerCase();
      if (!model.products.some((p) => p.product_id === id))
        throw new AuthError(404, "PRODUCT_NOT_FOUND", "Product unavailable");
      const byId = new Map(rows.map((r) => [r.id, r]));
      return {
        method: "similar",
        items: similarProducts(model, id, 8).map((p) =>
          card(byId.get(p.product_id)),
        ),
      };
    },
    async personal(auth) {
      if (!auth?.user?.roles?.includes("buyer"))
        throw new AuthError(403, "FORBIDDEN", "Buyer access required");
      const { rows, model, key } = await catalogue();
      const {
        rows: [r],
      } = await pool.query(
        `SELECT marketplace.recommendation_${mode}_interests($1) AS result`,
        [auth.user.id],
      );
      const interests = r?.result;
      let signal = null,
        signature = null;
      if (
        interests?.enabled === true &&
        interests.events?.some((e) => e.event_type === "view")
      ) {
        try {
          const trained = await loadCollaborative();
          if (
            trained?.mode === mode &&
            trained.completed === ALS_CONFIG.iterations &&
            trained.users.includes(auth.user.id)
          ) {
            // Recheck every eligible pair in the shared training population before using factors.
            // Changes in consent, account eligibility or published products invalidate the old model.
            const {
              rows: [fresh],
            } = await pool.query(
              `SELECT marketplace.recommendation_${mode}_als_signature() AS signature`,
            );
            if (fresh?.signature === trained.signature) {
              signal = collaborativeScores(trained, auth.user.id);
              signature = trained.signature;
            }
          }
        } catch {
          /* Invalid, missing or stale artifact cannot break storefront recommendations. */
        }
      }
      const { rankedScores, ...result } = rankBuyer(
        rows,
        model,
        interests,
        8,
        signal,
        true,
      );
      if (result.method === "recent")
        return popularFallback(
          pool,
          auth.user.id,
          mode,
          rows,
          interests,
          result,
          card,
          signal?.seen,
        );
      if (!rankedScores?.length) return result;
      // A fresh consent check in the database is required before emitting a run.
      const version = createHash("sha256")
        .update(
          JSON.stringify([
            "serving-v3",
            key,
            result.method,
            result.method === "content" ? null : signature,
          ]),
        )
        .digest("hex");
      try {
        const {
          rows: [run],
        } = await pool.query(
          `SELECT marketplace.register_${mode}_recommendation($1,$2,$3,$4::jsonb) AS run_id`,
          [auth.user.id, result.method, version, JSON.stringify(rankedScores)],
        );
        if (typeof run?.run_id === "string" && UUID.test(run.run_id))
          return { ...result, runId: run.run_id };
      } catch {
        /* Optional feedback failure must not break shopping. */
      }
      return rankBuyer(rows, model, null, 8);
    },
    readiness(auth) {
      return readinessForAdmin(pool, auth, mode);
    },
    async metrics(auth) {
      if (!auth?.user?.roles?.includes("admin"))
        throw new AuthError(403, "FORBIDDEN", "Administrator access required");
      const {
        rows: [r],
      } = await pool.query(
        `SELECT marketplace.${mode}_recommendation_metrics($1) AS result`,
        [auth.user.id],
      );
      return r.result;
    },
  };
}
