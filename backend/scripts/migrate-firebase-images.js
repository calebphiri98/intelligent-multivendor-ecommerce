// Development-only, non-destructive migration. Stop marketplace writes first.
import "dotenv/config";
import pg from "pg";
import { emulatorStorage } from "../src/images/storage.js";
import {
  cloudinaryStorage,
  validateWebp,
  cloudinaryPublicId,
} from "../src/images/cloudinary.js";
import { objectKey } from "../src/images/validation.js";
let client;
try {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.CONFIRM_IMAGE_MIGRATION !== "DEVELOPMENT"
  )
    throw Error("DEVELOPMENT_CONFIRMATION_REQUIRED");
  const owner = new URL(process.env.MARKETPLACE_OWNER_URL);
  if (
    !["postgres:", "postgresql:"].includes(owner.protocol) ||
    owner.hostname.includes("-pooler") ||
    owner.searchParams.get("sslmode") !== "verify-full" ||
    !owner.password ||
    ["marketplace_api", "marketplace_ml_reader"].includes(
      decodeURIComponent(owner.username),
    )
  )
    throw Error("OWNER_URI_REQUIRED");
  const application = new URL(process.env.DATABASE_URL);
  if (
    owner.hostname !== application.hostname.replace("-pooler.", ".") ||
    owner.pathname !== application.pathname
  )
    throw Error("WRONG_DATABASE");
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199";
  const source = await emulatorStorage();
  const target = await cloudinaryStorage();
  client = new pg.Client({
    connectionString: owner.toString(),
    connectionTimeoutMillis: 10000,
    query_timeout: 20000,
    enableChannelBinding: true,
  });
  await client.connect();
  await client.query("BEGIN READ ONLY");
  const {
    rows: [check],
  } = await client.query(
    "SELECT count(*)::int AS n FROM marketplace.schema_migrations WHERE version IN (5,19)",
  );
  if (check.n !== 2) throw Error("WRONG_DATABASE");
  const { rows } = await client.query(
    "SELECT id,product_id,object_key FROM marketplace.product_images ORDER BY id",
  );
  await client.query("COMMIT");
  let copied = 0,
    restored = 0,
    failed = 0;
  for (const row of rows) {
    try {
      const key = objectKey(row.product_id, row.id);
      if (key !== row.object_key) throw Error("INVALID_OBJECT_KEY");
      cloudinaryPublicId(key, "marketplace-development");
      let existing;
      try {
        existing = await target.read(key);
      } catch (e) {
        if (e.code !== 404) throw e;
      }
      let data;
      try {
        data = validateWebp(await source.read(key));
      } catch (e) {
        if (Number(e.code) === 404 && existing) {
          restored++;
          continue;
        }
        throw e;
      }
      if (existing) {
        if (!existing.equals(data)) throw Error("IMAGE_MISMATCH");
        restored++;
        continue;
      }
      await target.write(key, data);
      if (!(await target.read(key)).equals(data)) throw Error("IMAGE_MISMATCH");
      copied++;
    } catch {
      failed++;
      console.error("Image requires review:", row.id);
    }
  }
  console.log(
    JSON.stringify({
      referenced: rows.length,
      copied,
      already_available: restored,
      failed,
    }),
  );
  if (failed) throw Error("MIGRATION_INCOMPLETE");
  console.log(
    "PASS: All referenced images available in Cloudinary. Firebase source retained.",
  );
} catch (e) {
  console.error("FAIL: Image migration stopped", {
    code: e.code ?? "MIGRATION_FAILED",
  });
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
}
