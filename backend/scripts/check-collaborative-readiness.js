import { homedir } from "node:os";
import { join } from "node:path";
import { loadTrainingSnapshot } from "../src/recommendations/content-model.js";
import { collaborativeReadiness } from "../src/recommendations/readiness.js";
try {
  if (process.env.NODE_ENV === "production")
    throw new Error("Development only");
  const result = collaborativeReadiness(
    await loadTrainingSnapshot(join(homedir(), ".marketplace-ai")),
  );
  console.log(JSON.stringify(result, null, 2));
  console.log(
    result.ready
      ? "NOTICE: Dataset passes initial readiness heuristic; run train-marketplace-als.js."
      : "PASS: Collaborative training deferred; insufficient eligible data.",
  );
} catch (e) {
  console.error("FAIL: Readiness check stopped.", {
    code: e.code ?? "READINESS_FAILED",
  });
  process.exitCode = 1;
}
