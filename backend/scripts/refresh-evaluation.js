import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

function step(name, verbose = false) {
  const file = fileURLToPath(new URL("./" + name + ".js", import.meta.url));
  const result = spawnSync(process.execPath, [file], {
    stdio: ["ignore", verbose ? "inherit" : "ignore", "inherit"],
  });
  if (result.status !== 0) throw new Error(name);
}
try {
  if (process.env.NODE_ENV === "production" || process.argv.length > 2)
    throw new Error();
  step("export-training-data");
  step("build-content-model");
  step("evaluate-recommendations");
  const file = join(homedir(), ".marketplace-ai", "evaluation-test.json");
  const report = JSON.parse(await readFile(file, "utf8"));
  if (report.mode !== "test" || report.schemaVersion !== 1) throw new Error();
  for (const key of ["readiness", "trainingReadiness"]) {
    const {
      eligibleBuyers,
      sharedProducts,
      distinctPairs,
      minimums: m,
    } = report[key];
    console.log(key === "readiness" ? "Full snapshot" : "Training period");
    console.log(
      "  Eligible buyers",
      eligibleBuyers,
      "/",
      m.buyers,
      " | Shared products",
      sharedProducts,
      "/",
      m.sharedProducts,
      " | Distinct pairs",
      distinctPairs,
      "/",
      m.distinctPairs,
    );
  }
  console.log(
    "Offline evaluation",
    report.status,
    " | Buyers",
    report.cohorts.warm + report.cohorts.cold,
    " | ALS",
    report.alsStatus,
  );
  console.log("Local aggregate report", file);
  if (report.readiness.ready) step("train-marketplace-als", true);
  else
    console.log(
      "Collaborative training deferred. More consented product views are needed.",
    );
} catch {
  console.error(
    "Evaluation workflow stopped. Verify the local test reader and the last completed step before using a report.",
  );
  process.exitCode = 1;
}
