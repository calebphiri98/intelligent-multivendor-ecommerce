import { homedir } from "node:os";
import { join } from "node:path";
import { writeFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { loadTrainingSnapshot } from "../src/recommendations/content-model.js";
import { evaluateSnapshot } from "../src/recommendations/evaluation.js";
const dir = join(homedir(), ".marketplace-ai"),
  target = join(dir, "evaluation-test.json"),
  temp = join(dir, `.evaluation-${randomUUID()}.tmp`);
try {
  if (process.env.NODE_ENV === "production")
    throw new Error("Development evaluation only");
  const report = evaluateSnapshot(await loadTrainingSnapshot(dir));
  await writeFile(temp, JSON.stringify(report, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  await rename(temp, target);
  console.log(JSON.stringify(report, null, 2));
  console.log("Aggregate report: " + target);
} catch {
  console.error(
    "Evaluation failed: verify the local test snapshot and capacity. No fresh report produced.",
  );
  process.exitCode = 1;
} finally {
  await rm(temp, { force: true });
}
