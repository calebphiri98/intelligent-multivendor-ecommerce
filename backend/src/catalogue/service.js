import { AuthError, bad, only, textField } from "../auth/security.js";
import { randomUUID } from "node:crypto";
const states = ["draft", "pending", "published", "rejected", "archived"];
const fields = ["categoryId", "name", "description", "brand", "attributes"];
export function id(v) {
  if (
    typeof v !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  )
    throw bad("Invalid identifier");
  return v;
}
function slug(v) {
  v = textField(v, "slug", 100);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)) throw bad("Invalid slug");
  return v;
}
function obj(v, label) {
  if (
    !v ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    Object.keys(v).length > 30
  )
    throw bad(`Invalid ${label}`);
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      textField(k, "attribute name", 60),
      textField(x, "attribute value", 200),
    ]),
  );
}
function decimal(v, label) {
  if (
    typeof v !== "string" ||
    !/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(v) ||
    Number(v) <= 0
  )
    throw bad(`Invalid ${label}; use a positive decimal string`);
  return v;
}
function stock(v) {
  if (!Number.isSafeInteger(v) || v < 0 || v > 100000000)
    throw bad("Invalid stock");
  return v;
}
export function sku(v) {
  only(v, ["skuCode", "label", "options", "price", "salePrice", "stock"]);
  const price = decimal(v.price, "price"),
    salePrice = v.salePrice == null ? null : decimal(v.salePrice, "sale price");
  if (salePrice !== null && Number(salePrice) >= Number(price))
    throw bad("Sale price must be lower than price");
  return {
    skuCode: textField(v.skuCode, "SKU code", 80),
    label: textField(v.label ?? "Default", "SKU label", 100),
    options: obj(v.options ?? {}, "options"),
    price,
    salePrice,
    stock: stock(v.stock ?? 0),
  };
}
export function productInput(body, create = false) {
  only(body, create ? [...fields, "slug", "skus"] : fields);
  if (!Object.keys(body).length) throw bad("Provide product fields");
  const out = {};
  if (create || "categoryId" in body) out.categoryId = id(body.categoryId);
  if (create || "name" in body) out.name = textField(body.name, "name", 240);
  if (create || "description" in body)
    out.description = textField(body.description ?? "", "description", 5000, 0);
  if (create || "brand" in body)
    out.brand = body.brand == null ? null : textField(body.brand, "brand", 120);
  if (create || "attributes" in body)
    out.attributes = obj(body.attributes ?? {}, "attributes");
  if (create) {
    out.slug =
      body.slug === undefined
        ? `${
            out.name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "")
              .slice(0, 70)
              .replace(/-$/, "") || "product"
          }-${randomUUID().slice(0, 8)}`
        : slug(body.slug);
    if (
      !Array.isArray(body.skus) ||
      body.skus.length < 1 ||
      body.skus.length > 50
    )
      throw bad("Provide 1–50 SKUs");
    out.skus = body.skus.map(sku);
    if (new Set(out.skus.map((x) => x.skuCode)).size !== out.skus.length)
      throw bad("Duplicate SKU code");
  }
  return out;
}
export function categoryInput(body, create = false) {
  only(body, create ? ["name", "slug", "parentId"] : ["name", "active"]);
  if (!Object.keys(body).length) throw bad("Provide category fields");
  const out = {};
  if (create || "name" in body)
    out.name = textField(body.name, "category name", 100);
  if (create) {
    if (body.slug !== undefined) out.slug = slug(body.slug);
    out.parentId = body.parentId == null ? null : id(body.parentId);
  }
  if ("active" in body) {
    if (typeof body.active !== "boolean") throw bad("Invalid active flag");
    out.active = body.active;
  }
  return out;
}
export function moderation(body) {
  only(body, ["action", "reason"]);
  const action = body.action;
  if (!["approve", "reject", "remove"].includes(action))
    throw bad("Invalid action");
  const reason =
    body.reason == null ? null : textField(body.reason, "reason", 1000);
  if (action !== "approve" && !reason) throw bad("Reason required");
  return { action, reason };
}
export function pagination(query, mode = "public") {
  only(
    query,
    mode === "public"
      ? [
          "q",
          "categoryId",
          "sellerId",
          "minPrice",
          "maxPrice",
          "available",
          "sort",
          "limit",
          "offset",
        ]
      : ["status", "limit", "offset"],
  );
  const int = (v, d, min, max) => {
    if (v === undefined) return d;
    if (
      typeof v !== "string" ||
      !/^\d{1,9}$/.test(v) ||
      Number(v) < min ||
      Number(v) > max
    )
      throw bad("Invalid pagination");
    return Number(v);
  };
  const p = {
    limit: int(query.limit, 20, 1, 100),
    offset: int(query.offset, 0, 0, 100000),
  };
  if (mode !== "public") {
    p.status = query.status ?? null;
    if (p.status !== null && !states.includes(p.status))
      throw bad("Invalid status");
    return p;
  }
  p.q = query.q === undefined ? "" : textField(query.q, "search", 150, 0);
  p.categoryId = query.categoryId === undefined ? null : id(query.categoryId);
  p.sellerId = query.sellerId === undefined ? null : id(query.sellerId);
  p.minPrice =
    query.minPrice === undefined ? null : decimal(query.minPrice, "minPrice");
  p.maxPrice =
    query.maxPrice === undefined ? null : decimal(query.maxPrice, "maxPrice");
  if (
    p.minPrice !== null &&
    p.maxPrice !== null &&
    Number(p.minPrice) > Number(p.maxPrice)
  )
    throw bad("Invalid price range");
  if (
    query.available !== undefined &&
    !["true", "false"].includes(query.available)
  )
    throw bad("Invalid availability");
  p.available = query.available === "true";
  p.sort = query.sort ?? (p.q ? "relevance" : "newest");
  if (!["newest", "price_asc", "price_desc", "relevance"].includes(p.sort))
    throw bad("Invalid sort");
  return p;
}
const missing = () =>
  new AuthError(404, "CATALOGUE_NOT_FOUND", "Catalogue record not found");
async function controlled(pool, sql, args) {
  try {
    const {
      rows: [r],
    } = await pool.query(sql, args);
    return r.result;
  } catch (e) {
    if (e.code === "42501")
      throw new AuthError(
        403,
        "FORBIDDEN",
        "Catalogue operation not permitted",
      );
    if (e.code === "P0002") throw missing();
    if (["23514", "23505", "23503", "40P01", "40001"].includes(e.code))
      throw new AuthError(
        409,
        "CATALOGUE_CONFLICT",
        "Catalogue conflict; check state or retry",
      );
    if (["22023", "22P02", "23502", "22003"].includes(e.code))
      throw bad("Invalid catalogue input");
    throw e;
  }
}
function page(items, p) {
  return {
    items: items.slice(0, p.limit),
    limit: p.limit,
    offset: p.offset,
    hasMore: items.length > p.limit,
  };
}
const publicFields =
  "id,seller_id,category_id,name,slug,description,brand,attributes,created_at,business_name,min_price,available_stock";
export function createCatalogueService(pool) {
  return {
    async categories(admin = false) {
      const { rows } = await pool.query(
        `SELECT id,parent_id,name,slug,active FROM marketplace.categories ${admin ? "" : "WHERE active"} ORDER BY name,id`,
      );
      return { items: rows };
    },
    async category(auth, body, pid = null) {
      return controlled(
        pool,
        "SELECT marketplace.manage_category($1,$2,$3::jsonb) AS result",
        [
          auth.user.id,
          pid === null ? null : id(pid),
          JSON.stringify(categoryInput(body, pid === null)),
        ],
      );
    },
    async create(auth, body) {
      return controlled(
        pool,
        "SELECT marketplace.manage_product($1,NULL,'create',$2::jsonb) AS result",
        [auth.user.id, JSON.stringify(productInput(body, true))],
      );
    },
    async edit(auth, pid, body) {
      return controlled(
        pool,
        "SELECT marketplace.manage_product($1,$2,'edit',$3::jsonb) AS result",
        [auth.user.id, id(pid), JSON.stringify(productInput(body))],
      );
    },
    async action(auth, pid, action, body) {
      let v;
      if (action === "moderate") v = moderation(body);
      else {
        only(body ?? {}, []);
        v = { action };
      }
      return controlled(
        pool,
        "SELECT marketplace.manage_product($1,$2,$3,$4::jsonb) AS result",
        [
          auth.user.id,
          id(pid),
          v.action,
          JSON.stringify(v.reason ? { reason: v.reason } : {}),
        ],
      );
    },
    async privateList(auth, query, admin = false) {
      const p = pagination(query, "private");
      const items = await controlled(
        pool,
        "SELECT marketplace.catalogue_private($1,NULL,$2,$3,$4,$5) AS result",
        [auth.user.id, admin, p.status, p.limit + 1, p.offset],
      );
      return page(items, p);
    },
    async privateGet(auth, pid, admin = false) {
      return controlled(
        pool,
        "SELECT marketplace.catalogue_private($1,$2,$3,NULL,1,0) AS result",
        [auth.user.id, id(pid), admin],
      );
    },
    async publicList(query) {
      const p = pagination(query);
      const order = {
        newest: "created_at DESC,id DESC",
        price_asc: "min_price ASC,id",
        price_desc: "min_price DESC,id",
        relevance:
          "ts_rank(search_document,websearch_to_tsquery('simple',$1)) DESC,created_at DESC,id DESC",
      }[p.sort];
      const { rows } = await pool.query(
        `SELECT ${publicFields},(SELECT object_key FROM marketplace.public_catalogue_images i WHERE i.product_id=v.id ORDER BY i.position LIMIT 1) AS image_object_key,(SELECT id FROM marketplace.public_catalogue_images i WHERE i.product_id=v.id ORDER BY i.position LIMIT 1) AS image_id FROM marketplace.public_catalogue_products v WHERE ($1='' OR search_document @@ websearch_to_tsquery('simple',$1)) AND ($2::uuid IS NULL OR category_id=$2) AND ($3::uuid IS NULL OR seller_id=$3) AND ($4::numeric IS NULL OR min_price >= $4) AND ($5::numeric IS NULL OR min_price <= $5) AND (NOT $6::boolean OR available_stock>0) ORDER BY ${order} LIMIT $7 OFFSET $8`,
        [
          p.q,
          p.categoryId,
          p.sellerId,
          p.minPrice,
          p.maxPrice,
          p.available,
          p.limit + 1,
          p.offset,
        ],
      );
      return page(rows, p);
    },
    async publicGet(pid) {
      const {
        rows: [p],
      } = await pool.query(
        `SELECT ${publicFields},(SELECT coalesce(jsonb_agg(to_jsonb(k)||jsonb_build_object('price',k.price::text,'sale_price',k.sale_price::text) ORDER BY k.id),'[]'::jsonb) FROM marketplace.public_catalogue_skus k WHERE k.product_id=v.id) AS skus,(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.position),'[]'::jsonb) FROM marketplace.public_catalogue_images i WHERE i.product_id=v.id) AS images FROM marketplace.public_catalogue_products v WHERE id=$1`,
        [id(pid)],
      );
      if (!p) throw missing();
      return p;
    },
  };
}
