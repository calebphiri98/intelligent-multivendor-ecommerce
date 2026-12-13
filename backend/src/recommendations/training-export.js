import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { recommendationMode, readerRole } from "./mode.js";

export const READER_ROLE = "marketplace_ml_reader";
export const EXPORT_VIEWS = [
  "ml_test_catalogue",
  "ml_test_interactions",
  "ml_test_ratings",
];
const specifications = [
  [
    "catalogue",
    "SELECT product_id,category_id,category_name,name,brand,description,in_stock FROM marketplace.ml_test_catalogue ORDER BY product_id LIMIT $1",
    20000,
  ],
  [
    "interactions",
    "SELECT event_id,buyer_id,event_type,product_id,category_id,occurred_at FROM marketplace.ml_test_interactions ORDER BY occurred_at,event_id LIMIT $1",
    100000,
  ],
  [
    "ratings",
    "SELECT buyer_id,product_id,rating,occurred_at FROM marketplace.ml_test_ratings ORDER BY occurred_at,buyer_id,product_id LIMIT $1",
    50000,
  ],
];

export function readerUrl(value, mode = "test") {
  const url = new URL(value ?? "");
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    decodeURIComponent(url.username) !== readerRole(mode) ||
    !url.password ||
    !url.hostname ||
    url.pathname.length < 2 ||
    url.hostname.includes("-pooler") ||
    url.searchParams.get("sslmode") !== "verify-full"
  )
    throw new Error("Restricted direct reader URL required");
  return url.toString();
}

// Reject privileged credentials and unexpected access before reading any data.
export async function verifyReader(client, mode = "test") {
  const views = EXPORT_VIEWS.map((v) =>
    v.replace("ml_test_", `ml_${recommendationMode(mode)}_`),
  );
  const {
    rows: [r],
  } = await client.query(
    `SELECT current_user AS role,
    NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolinherit) AS restricted,
    NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid) AS no_memberships,
    NOT has_schema_privilege(current_user,'marketplace','CREATE') AS no_create,
    NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='marketplace' AND c.relkind IN ('r','p','v','m','f') AND NOT (c.relname = ANY($1::text[]))
      AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS no_other_tables,
    NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='marketplace' AND has_function_privilege(current_user,p.oid,'EXECUTE')) AS no_functions,
    (SELECT count(*)=3 AND coalesce(bool_and(has_table_privilege(current_user,c.oid,'SELECT') AND NOT has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),false)
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='marketplace' AND c.relname = ANY($1::text[])) AS views_read_only
    FROM pg_roles WHERE rolname=current_user`,
    [views],
  );
  if (
    !r ||
    r.role !== readerRole(mode) ||
    ![
      "restricted",
      "no_memberships",
      "no_create",
      "no_other_tables",
      "no_functions",
      "views_read_only",
    ].every((k) => r[k] === true)
  )
    throw new Error("ML reader permission verification failed");
}

export async function extractTrainingSnapshot(client, mode = "test") {
  recommendationMode(mode);
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await client.query("SET LOCAL statement_timeout = '30s'");
    await verifyReader(client, mode);
    const {
      rows: [clock],
    } = await client.query("SELECT transaction_timestamp() AS extracted_at");
    const data = {};
    for (const [name, sql, max] of specifications) {
      const { rows } = await client.query(
        sql.replaceAll("ml_test_", `ml_${mode}_`),
        [max + 1],
      );
      if (rows.length > max) throw new Error(`${name} exceeds snapshot limit`);
      data[name] = rows;
    }
    const counts = Object.fromEntries(
      Object.entries(data).map(([name, rows]) => [name, rows.length]),
    );
    const productEvents = data.interactions.filter(
      (r) => r.event_type === "view",
    );
    const distinctBuyers = new Set(productEvents.map((r) => r.buyer_id)).size;
    const distinctPairs = new Set(
      productEvents.map((r) => `${r.buyer_id}:${r.product_id}`),
    ).size;
    const summary = {
      schema_version: 1,
      mode,
      extracted_at: clock.extracted_at,
      counts,
      product_view_events: productEvents.length,
      category_events: counts.interactions - productEvents.length,
      distinct_view_buyers: distinctBuyers,
      distinct_view_pairs: distinctPairs,
      scope: `${mode} only; current consent and current published catalogue; legacy unscoped events excluded; no payment records`,
    };
    await client.query("COMMIT");
    return { summary, data };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

export async function writeSnapshot(directory, snapshot) {
  if (snapshot.summary?.mode !== "test")
    throw new Error("Live raw snapshots must not be persisted");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const payload = JSON.stringify(snapshot.data);
  const contents = JSON.stringify({
    ...snapshot.summary,
    data_sha256: createHash("sha256").update(payload).digest("hex"),
    data: snapshot.data,
  });
  const temp = join(directory, `.snapshot-${randomUUID()}.tmp`);
  const target = join(directory, "training-test.json");
  try {
    await writeFile(temp, contents, { flag: "wx", mode: 0o600 });
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
  return target;
}
