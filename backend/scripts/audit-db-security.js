// Read-only development runtime role audit. Does not inspect data values or print credentials.
import { readConfig } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";
const protectedTables = [
  "products",
  "product_skus",
  "product_images",
  "inventory_movements",
  "addresses",
  "carts",
  "cart_items",
  "wishlist_items",
  "orders",
  "buyer_hidden_orders",
  "seller_orders",
  "order_items",
  "order_status_history",
  "payments",
  "payment_events",
  "refunds",
  "shipments",
  "product_reviews",
  "support_cases",
  "support_messages",
  "notifications",
  "audit_logs",
  "privacy_preferences",
  "user_interactions",
  "recommendation_runs",
  "recommendation_items",
  "rating_signals",
  "category_requests",
  "ml_test_catalogue",
  "ml_test_interactions",
  "ml_test_ratings",
  "ml_live_catalogue",
  "ml_live_interactions",
  "ml_live_ratings",
];
const expectedFunctions = [
  "marketplace.manage_buyer_order(uuid,uuid,text)",
  "marketplace.admin_user_directory(uuid,text,text,text,integer,integer)",
  "marketplace.admin_account_decision(uuid,uuid,text,text,timestamptz)",
  "marketplace.admin_delete_category(uuid,uuid,text,text)",
  "marketplace.admin_buyer_access(uuid,uuid,text,text,timestamptz)",
  "marketplace.recommendation_readiness(uuid,text,integer)",
  "marketplace.recommendation_popular(uuid,text)",
  "marketplace.hide_sandbox_category(uuid,uuid,text)",
  "marketplace.recommendation_test_interests(uuid)",
  "marketplace.recommendation_test_als_signature()",
  "marketplace.register_test_recommendation(uuid,text,text,jsonb)",
  "marketplace.test_recommendation_metrics(uuid)",
  "marketplace.recommendation_live_interests(uuid)",
  "marketplace.recommendation_live_als_signature()",
  "marketplace.register_live_recommendation(uuid,text,text,jsonb)",
  "marketplace.live_recommendation_metrics(uuid)",
  "marketplace.record_interaction(uuid,text,text,uuid,uuid,uuid,uuid)",
  "marketplace.reporting_summary(uuid,text,text,date,date,text,integer)",
  "marketplace.paychangu_confirm(text,text,text,numeric,text)",
  "marketplace.paychangu_reconciliation_queue(uuid,text,text,uuid,integer)",
  "marketplace.notification_read(uuid,text,boolean,integer,integer)",
  "marketplace.support_read(uuid,text,uuid,text,integer,integer)",
];
let pool,
  client,
  failures = 0;
function check(ok, label) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}
try {
  pool = createPool(readConfig());
  client = await pool.connect();
  await client.query("BEGIN READ ONLY");
  const {
    rows: [r],
  } = await client.query(
    `SELECT current_user AS role_name,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls,has_schema_privilege(current_user,'marketplace','CREATE') AS schema_create,pg_has_role(current_user,(SELECT nspowner FROM pg_namespace WHERE nspname='marketplace'),'MEMBER') AS owner_member FROM pg_roles WHERE rolname=current_user`,
  );
  check(r.role_name === "marketplace_api", "Expected restricted runtime role");
  check(
    !r.rolsuper &&
      !r.rolcreaterole &&
      !r.rolcreatedb &&
      !r.rolreplication &&
      !r.rolbypassrls,
    "No elevated role flags",
  );
  check(
    !r.schema_create && !r.owner_member,
    "Cannot create objects in or assume ownership of marketplace schema",
  );
  const { rows: tables } = await client.query(
    `SELECT name, to_regclass('marketplace.'||name) IS NOT NULL AS present,
 CASE WHEN to_regclass('marketplace.'||name) IS NULL THEN true ELSE
 has_table_privilege(current_user,to_regclass('marketplace.'||name),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,to_regclass('marketplace.'||name),'SELECT,INSERT,UPDATE,REFERENCES') END AS exposed
 FROM unnest($1::text[]) AS t(name)`,
    [protectedTables],
  );
  for (const row of tables)
    check(row.present && !row.exposed, `No direct access to ${row.name}`);
  const {
    rows: [a],
  } =
    await client.query(`SELECT has_table_privilege(current_user,'marketplace.user_roles','INSERT,UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege(current_user,'marketplace.user_roles','INSERT,UPDATE') AS role_write,
 has_column_privilege(current_user,'marketplace.users','status','UPDATE') AS status_write,
 has_column_privilege(current_user,'marketplace.seller_profiles','status','UPDATE') AS seller_status_write,
 has_table_privilege(current_user,'marketplace.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege(current_user,'marketplace.schema_migrations','INSERT,UPDATE') AS migration_write`);
  check(
    !a.role_write &&
      !a.status_write &&
      !a.seller_status_write &&
      !a.migration_write,
    "No direct role escalation, approval or migration writes",
  );
  const { rows: funcs } = await client.query(
    `SELECT signature,coalesce(has_function_privilege(current_user,to_regprocedure(signature),'EXECUTE'),false) AS allowed FROM unnest($1::text[]) AS f(signature)`,
    [expectedFunctions],
  );
  for (const f of funcs)
    check(f.allowed, `Expected controlled API function ${f.signature}`);
  const { rows: publicFunctions } = await client.query(
    `SELECT p.oid::regprocedure::text AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='marketplace' AND p.prosecdef AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') ORDER BY 1`,
  );
  check(
    publicFunctions.length === 0,
    "No PUBLIC execute on marketplace security-definer functions",
  );
  for (const f of publicFunctions) console.log(`REVIEW: ${f.signature}`);
  await client.query("ROLLBACK");
  console.log(
    failures
      ? `FAIL: ${failures} privilege checks require review`
      : "PASS: database privilege audit",
  );
  if (failures) process.exitCode = 1;
} catch (error) {
  console.error("FAIL: database security audit could not complete", {
    code: error.code ?? "CONFIG_OR_CONNECTION",
  });
  process.exitCode = 1;
} finally {
  if (client) {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
  if (pool) await pool.end();
}
