// Owner-only CLI. Inputs supplied by PowerShell secure prompt; never log credentials.
import pg from "pg";
import {
  hashPassword,
  emailField,
  passwordField,
  textField,
} from "../src/auth/security.js";
let c;
try {
  const url = new URL(process.env.MARKETPLACE_OWNER_URL || "");
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname.includes("-pooler") ||
    !url.username ||
    !url.password
  )
    throw new Error("Direct owner URI required");
  url.searchParams.set("sslmode", "verify-full");
  const email = emailField(process.env.MARKETPLACE_ADMIN_EMAIL),
    name = textField(process.env.MARKETPLACE_ADMIN_NAME, "name", 150),
    password = passwordField(process.env.MARKETPLACE_ADMIN_PASSWORD, true);
  const hash = await hashPassword(password);
  c = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 10000,
    enableChannelBinding: true,
  });
  await c.connect();
  await c.query("BEGIN");
  const { rows } = await c.query(
    "SELECT version FROM marketplace.schema_migrations WHERE version=2",
  );
  if (rows.length !== 1) throw new Error("Migration 2 required");
  const {
    rows: [u],
  } = await c.query(
    "INSERT INTO marketplace.users(email,password_hash,full_name) VALUES($1,$2,$3) RETURNING id",
    [email, hash, name],
  );
  await c.query(
    "INSERT INTO marketplace.user_roles(user_id,role_code) VALUES($1,'admin')",
    [u.id],
  );
  await c.query(
    "INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id) VALUES(NULL,'bootstrap_admin','user',$1)",
    [u.id],
  );
  await c.query("COMMIT");
  console.log("PASS: administrator created");
} catch (e) {
  if (c) await c.query("ROLLBACK").catch(() => {});
  console.error(
    "Admin creation failed (existing email, configuration, or privileges)",
    { code: e.code ?? "PRECONDITION_FAILED" },
  );
  process.exitCode = 1;
} finally {
  if (c) await c.end().catch(() => {});
}
