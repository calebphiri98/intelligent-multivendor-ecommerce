import pg from "pg";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { extractTrainingSnapshot } from "./training-export.js";
import { prepareALS, trainALS } from "./als-model.js";
import { liveWorkerOptions } from "./runtime.js";

async function main() {
  const opts = liveWorkerOptions(process.env);
  const arg = process.argv[2] ?? "--once";
  if (!["--once", "--watch"].includes(arg) || process.argv.length > 3)
    throw new Error("Use --once or --watch");
  await mkdir(opts.directory, { recursive: true, mode: 0o700 });
  const abort = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"])
    process.once(sig, () => abort.abort());
  do {
    try {
      const client = new pg.Client({
        connectionString: opts.url,
        connectionTimeoutMillis: 15000,
        enableChannelBinding: true,
      });
      let snapshot;
      try {
        await client.connect();
        snapshot = await extractTrainingSnapshot(client, "live");
      } finally {
        await client.end().catch(() => {});
      }
      const data = prepareALS(
        {
          ...snapshot.summary,
          data: snapshot.data,
          data_sha256: createHash("sha256")
            .update(JSON.stringify(snapshot.data))
            .digest("hex"),
        },
        "live",
      );
      const result = await trainALS(
        opts.directory,
        data,
        (i) => console.log(`Live ALS checkpoint ${i}/30`),
        "live",
      );
      await writeFile(
        join(opts.directory, "live-heartbeat"),
        String(Date.now()),
        { mode: 0o600 },
      );
      console.log(
        JSON.stringify({
          mode: "live",
          counts: snapshot.summary.counts,
          status: result.status,
          reason: result.reason ?? null,
        }),
      );
    } catch (e) {
      console.error("Live training cycle failed");
      if (arg === "--once") throw e;
    }
    if (arg === "--once" || abort.signal.aborted) break;
    await delay(300000, null, { signal: abort.signal }).catch((e) => {
      if (e.name !== "AbortError") throw e;
    });
  } while (!abort.signal.aborted);
}
main().catch(() => {
  console.error(
    "Live worker stopped. Verify isolated reader and model configuration.",
  );
  process.exitCode = 1;
});
