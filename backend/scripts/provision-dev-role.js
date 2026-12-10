// Run once using a direct owner connection supplied only in the process environment.
// No owner credentials are written to disk. Creates a login with health-check access only.
import pg from "pg";
import { randomBytes } from "node:crypto";
import { writeFile, access } from "node:fs/promises";
const role = "marketplace_api";
let client,
  committed = false;
try {
  try {
    await access(".env");
    throw new Error("Existing .env; refusing to overwrite");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const owner = new URL(process.env.MARKETPLACE_OWNER_URL ?? "");
  if (
    !["postgres:", "postgresql:"].includes(owner.protocol) ||
    !owner.username ||
    !owner.password ||
    owner.hostname.includes("-pooler")
  )
    throw new Error("A direct owner URL is required");
  owner.searchParams.set("sslmode", "verify-full");
  const password = randomBytes(32).toString("hex");
  client = new pg.Client({
    connectionString: owner.toString(),
    connectionTimeoutMillis: 10000,
    enableChannelBinding: true,
  });
  await client.connect();
  await client.query("BEGIN");
  const { rows: migration } = await client.query(
    "SELECT version FROM marketplace.schema_migrations WHERE version=1",
  );
  if (migration.length !== 1)
    throw new Error("Wrong database or migration missing");
  const { rows } = await client.query(
    "SELECT 1 FROM pg_roles WHERE rolname=$1",
    [role],
  );
  if (rows.length)
    throw new Error("marketplace_api already exists; refusing to reset it");
  // Server-side identifier/literal quoting; generated password is never printed.
  const { rows: ddl } = await client.query(
    "SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD %L', $1::text, $2::text) AS sql",
    [role, password],
  );
  await client.query(ddl[0].sql);
  await client.query("GRANT USAGE ON SCHEMA marketplace TO marketplace_api");
  await client.query(
    "GRANT SELECT ON marketplace.schema_migrations TO marketplace_api",
  );
  await client.query("COMMIT");
  committed = true;
  owner.username = role;
  owner.password = password;
  await writeFile(
    ".env",
    `NODE_ENV=development\nHOST=127.0.0.1\nPORT=5000\nDATABASE_URL=${owner.toString()}\nCORS_ORIGIN=http://localhost:5173\nDB_POOL_MAX=5\n`,
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    "PASS: marketplace_api created; backend/.env saved with restricted credentials",
  );
} catch (error) {
  if (client && !committed) {
    try {
      await client.query("ROLLBACK");
    } catch {}
  }
  console.error(
    committed
      ? "Role created but .env could not be saved; ask for recovery before retrying."
      : "Provisioning stopped; check direct owner URL, role permissions, existing role and .env.",
    {
      code:
        error.code ??
        ([
          "Existing .env; refusing to overwrite",
          "A direct owner URL is required",
          "Wrong database or migration missing",
          "marketplace_api already exists; refusing to reset it",
        ].includes(error.message)
          ? error.message
          : "UNKNOWN_PRECONDITION_FAILED"),
    },
  );
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
}
