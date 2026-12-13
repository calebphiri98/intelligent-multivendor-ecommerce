// Release contract: payment reconciliation requires migrations 1 through 23.
export const REQUIRED_MIGRATION = 23;
export async function verifyReleaseMigrations(pool) {
  const { rows } = await pool.query(
    "SELECT version FROM marketplace.schema_migrations WHERE version BETWEEN 1 AND $1 ORDER BY version",
    [REQUIRED_MIGRATION],
  );
  const versions = rows.map((row) => Number(row.version));
  if (
    versions.length !== REQUIRED_MIGRATION ||
    versions.some((v, i) => v !== i + 1)
  ) {
    throw Object.assign(new Error("Required marketplace migrations missing"), {
      code: "MIGRATION_INCOMPLETE",
    });
  }
  return { migration: REQUIRED_MIGRATION };
}
