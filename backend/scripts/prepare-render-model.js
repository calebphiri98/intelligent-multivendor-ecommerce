import pg from "pg";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import {
  readerUrl,
  extractTrainingSnapshot,
} from "../src/recommendations/training-export.js";
import { databaseIdentity } from "../src/recommendations/runtime.js";
import {
  ALS_CONFIG,
  prepareALS,
  initialModel,
  iterateALS,
} from "../src/recommendations/als-model.js";
import {
  wrapRenderModel,
  RENDER_MODEL_LIMIT,
} from "../src/recommendations/render-model.js";
const dir = join(homedir(), ".marketplace-ai"),
  target = join(dir, "omnishop-als-test.json"),
  temp = join(dir, `.render-${randomUUID()}.tmp`);
let client;
try {
  if (process.env.NODE_ENV === "production")
    throw new Error("Development only");
  const expected = process.env.MARKETPLACE_DEMO_DATABASE_ID;
  const { databaseUrl } = JSON.parse(
    await readFile(join(dir, "reader.json"), "utf8"),
  );
  const url = readerUrl(databaseUrl),
    identity = databaseIdentity(url, "marketplace_ml_reader");
  if (identity !== expected)
    throw new Error("Reader must match hosted sandbox identity");
  // Never publish a stale local export or use API/owner credentials for training.
  await rm(target, { force: true });
  client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 10000,
    enableChannelBinding: true,
  });
  await client.connect();
  const snap = await extractTrainingSnapshot(client);
  await client.end();
  client = null;
  const snapshot = {
    ...snap.summary,
    data: snap.data,
    data_sha256: createHash("sha256")
      .update(JSON.stringify(snap.data))
      .digest("hex"),
  };
  const data = prepareALS(snapshot);
  if (!data.ready) {
    console.log(
      JSON.stringify(
        { status: "deferred", readiness: data.readiness },
        null,
        2,
      ),
    );
  } else if (data.users.length > 500 || data.items.length > 500) {
    console.log("DEFERRED: local hosted-model preparation capacity exceeded.");
  } else {
    let model = initialModel(data);
    while (model.completed < ALS_CONFIG.iterations) {
      model = iterateALS(model, data);
      console.log(`ALS iteration ${model.completed}/${ALS_CONFIG.iterations}`);
    }
    const body = wrapRenderModel(model, identity);
    if (Buffer.byteLength(body) > RENDER_MODEL_LIMIT) {
      console.log(
        "DEFERRED: artifact exceeds conservative Render secret-file size limit.",
      );
    } else {
      await writeFile(temp, body, { flag: "wx", mode: 0o600 });
      await rename(temp, target);
      console.log("PRIVATE sandbox model ready: " + target);
      console.log("Do not upload to chat, GitHub or public storage.");
    }
  }
} catch {
  console.error(
    "Hosted model preparation failed: check restricted reader, sandbox identity and capacity.",
  );
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
  await rm(temp, { force: true });
}
