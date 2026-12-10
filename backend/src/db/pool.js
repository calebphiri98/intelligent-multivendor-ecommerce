import pg from "pg";
const { Pool } = pg;

export function createPool(config) {
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: config.poolMax,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    query_timeout: 10000,
    enableChannelBinding: true,
  });
  pool.on("error", (error) =>
    console.error("Idle database connection failed", {
      code: error.code ?? "UNKNOWN",
    }),
  );
  return pool;
}

export async function verifyDatabase(pool) {
  const { rows } = await pool.query(
    "SELECT version FROM marketplace.schema_migrations WHERE version = $1",
    [1],
  );
  if (rows.length !== 1)
    throw new Error("Required marketplace migration 1 is missing");
  return { migration: rows[0].version };
}
