import pg from "pg";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  readerUrl,
  extractTrainingSnapshot,
  writeSnapshot,
} from "../src/recommendations/training-export.js";
const directory = join(homedir(), ".marketplace-ai");
let client;
try {
  if (process.env.NODE_ENV === "production")
    throw new Error("Development exporter only");
  const config = JSON.parse(
    await readFile(join(directory, "reader.json"), "utf8"),
  );
  client = new pg.Client({
    connectionString: readerUrl(config.databaseUrl),
    connectionTimeoutMillis: 10000,
    enableChannelBinding: true,
  });
  await client.connect();
  const snapshot = await extractTrainingSnapshot(client);
  await writeSnapshot(directory, snapshot);
  console.log(JSON.stringify(snapshot.summary, null, 2));
  console.log(
    "PASS: Development training snapshot exported locally. Do not upload or commit it.",
  );
  if (!snapshot.summary.product_view_events)
    console.log(
      "NOTICE: No eligible product views; collaborative training is not ready.",
    );
} catch (e) {
  console.error(
    "FAIL: Training export stopped; check migration, reader credentials and restricted permissions.",
    { code: e.code ?? "EXPORT_FAILED" },
  );
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
}
