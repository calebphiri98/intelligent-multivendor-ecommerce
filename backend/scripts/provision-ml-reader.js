// Run once as schema owner. The restricted credentials stay outside the repository.
import pg from "pg";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, rm, access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  READER_ROLE,
  verifyReader,
} from "../src/recommendations/training-export.js";
const directory = join(homedir(), ".marketplace-ai");
const credentialPath = join(directory, "reader.json");
let client,
  testClient,
  createdFile = false,
  committed = false,
  commitAttempted = false;
try {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await access(credentialPath);
    throw new Error(
      "Reader credential file already exists; refusing overwrite",
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const owner = new URL(process.env.MARKETPLACE_OWNER_URL ?? "");
  if (
    !["postgres:", "postgresql:"].includes(owner.protocol) ||
    !owner.username ||
    !owner.password ||
    !owner.hostname ||
    owner.pathname.length < 2 ||
    owner.hostname.includes("-pooler") ||
    owner.searchParams.get("sslmode") !== "verify-full" ||
    decodeURIComponent(owner.username) === "marketplace_api"
  )
    throw new Error(
      "Direct schema owner URL with sslmode=verify-full required",
    );
  client = new pg.Client({
    connectionString: owner.toString(),
    connectionTimeoutMillis: 10000,
    enableChannelBinding: true,
  });
  await client.connect();
  await client.query("BEGIN");
  const { rows } = await client.query(
    "SELECT version FROM marketplace.schema_migrations WHERE version=18",
  );
  if (rows.length !== 1) throw new Error("Migration 18 is required");
  const existing = await client.query(
    "SELECT 1 FROM pg_roles WHERE rolname=$1",
    [READER_ROLE],
  );
  if (existing.rowCount)
    throw new Error("Reader role already exists; refusing password reset");
  const password = randomBytes(32).toString("hex");
  const ddl = await client.query(
    "SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD %L',$1::text,$2::text) AS sql",
    [READER_ROLE, password],
  );
  await client.query(ddl.rows[0].sql);
  await client.query(
    "GRANT USAGE ON SCHEMA marketplace TO marketplace_ml_reader",
  );
  await client.query(
    "GRANT SELECT ON marketplace.ml_test_catalogue,marketplace.ml_test_interactions,marketplace.ml_test_ratings TO marketplace_ml_reader",
  );
  const reader = new URL(owner.toString());
  reader.username = READER_ROLE;
  reader.password = password;
  await writeFile(
    credentialPath,
    JSON.stringify({ databaseUrl: reader.toString() }, null, 2),
    { flag: "wx", mode: 0o600 },
  );
  createdFile = true;
  commitAttempted = true;
  await client.query("COMMIT");
  committed = true;
  testClient = new pg.Client({
    connectionString: reader.toString(),
    connectionTimeoutMillis: 10000,
    enableChannelBinding: true,
  });
  await testClient.connect();
  await verifyReader(testClient);
  console.log(
    "PASS: Restricted ML reader created and verified. Credentials saved in user profile outside Git.",
  );
} catch (e) {
  if (client && !committed) await client.query("ROLLBACK").catch(() => {});
  if (createdFile && !commitAttempted)
    await rm(credentialPath, { force: true }).catch(() => {});
  console.error("FAIL: ML reader provisioning stopped.", {
    code: e.code ?? "PRECONDITION_FAILED",
  });
  if (commitAttempted)
    console.error(
      "Role may exist. Credential file retained; do not reset blindly. Run export to verify or inspect grants.",
    );
  process.exitCode = 1;
} finally {
  if (testClient) await testClient.end().catch(() => {});
  if (client) await client.end().catch(() => {});
}
