import { homedir } from "node:os";
import { join } from "node:path";
import { loadTrainingSnapshot } from "../src/recommendations/content-model.js";
import { prepareALS, trainALS } from "../src/recommendations/als-model.js";
try {
  if (process.env.NODE_ENV === "production")
    throw new Error("Development only");
  const directory = join(homedir(), ".marketplace-ai");
  const data = prepareALS(await loadTrainingSnapshot(directory));
  const result = await trainALS(directory, data, (iteration, loss) =>
    console.log(
      `CHECKPOINT SAVED: ALS iteration ${iteration}/30 | objective ${loss.toFixed(6)}`,
    ),
  );
  console.log(
    JSON.stringify({ ...result, readiness: data.readiness }, null, 2),
  );
  console.log(
    result.status === "deferred"
      ? "PASS: ALS safely deferred; content recommendations remain available."
      : "PASS: Development ALS model completed and saved.",
  );
} catch (e) {
  console.error(
    "FAIL: ALS training stopped. Check local snapshot and checkpoint integrity.",
    { code: e.code ?? "ALS_FAILED" },
  );
  process.exitCode = 1;
}
