import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import dotenv from "dotenv";
import { spawnSync } from "node:child_process";
import { databaseIdentity } from "../src/recommendations/runtime.js";
async function main() {
  const saved = JSON.parse(
    await readFile(
      join(homedir(), ".marketplace-staging", "database.json"),
      "utf8",
    ),
  );
  if (saved.purpose !== "isolated-staging-database")
    throw new Error("Invalid staging credentials");
  const dev = dotenv.parse(await readFile(".env"));
  const id = databaseIdentity(saved.databaseUrl, "marketplace_api");
  const a = new URL(saved.databaseUrl),
    b = new URL(dev.DATABASE_URL);
  if (a.hostname === b.hostname.replace(/-pooler(?=\.)/, ""))
    throw new Error("Development endpoint forbidden");
  if (process.env.DATABASE_URL && process.env.DATABASE_URL !== dev.DATABASE_URL)
    throw new Error("Unexpected inherited database override");
  for (const script of [
    "scripts/check-db.js",
    "scripts/audit-db-security.js",
  ]) {
    const r = spawnSync(process.execPath, [script], {
      env: {
        ...process.env,
        DATABASE_URL: saved.databaseUrl,
        NODE_ENV: "development",
      },
      stdio: "inherit",
      timeout: 120000,
    });
    if (r.status !== 0) throw new Error("Staging verification failed");
  }
  console.log(
    "PASS: Isolated staging migration and API role verification. Database identity:",
    id,
  );
}
main().catch(() => {
  console.error(
    "FAIL: Isolated staging verification stopped. Check staging migration 023 and private credentials.",
  );
  process.exitCode = 1;
});
