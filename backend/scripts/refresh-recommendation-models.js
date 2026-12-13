import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
const args = process.argv.slice(2),
  watch = args.length === 1 && args[0] === "--watch";
if (process.env.NODE_ENV === "production" || (args.length && !watch)) {
  console.error(
    "Development only. Usage: node scripts/refresh-recommendation-models.js [--watch]",
  );
  process.exit(1);
}
let stopping = false;
const controller = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    stopping = true;
    controller.abort();
  });
do {
  let ok = true;
  for (const script of [
    "export-training-data.js",
    "build-content-model.js",
    "train-marketplace-als.js",
  ]) {
    if (stopping) break;
    const result = spawnSync(process.execPath, [`scripts/${script}`], {
      stdio: "inherit",
      timeout: 15 * 60 * 1000,
    });
    if (result.status !== 0) {
      ok = false;
      console.error("Refresh stopped:", script);
      break;
    }
  }
  if (!ok && !watch) {
    process.exitCode = 1;
    break;
  }
  if (!watch || stopping) break;
  console.log("Next development refresh in 5 minutes. Ctrl+C to stop.");
  await delay(300000, null, { signal: controller.signal }).catch((e) => {
    if (e.name !== "AbortError") throw e;
  });
} while (!stopping);
