// Isolated experiment. Does not connect to Neon or use real buyer data.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  evaluateSnapshot,
  splitSnapshot,
} from "../src/recommendations/evaluation.js";
import {
  ALS_CONFIG,
  prepareALS,
  trainALS,
  loadALS,
  collaborativeScores,
} from "../src/recommendations/als-model.js";
import { fitContentModel } from "../src/recommendations/content-model.js";
import { rankBuyer } from "../src/recommendations/serving.js";

const id = (n) => `f29fa9e0-0000-4000-8000-${String(n).padStart(12, "0")}`;
const categories = [
  ["Footwear", "running walking leather comfort"],
  ["Electronics", "wireless digital portable charge"],
  ["Home", "kitchen ceramic storage furniture"],
  ["Clothing", "cotton casual formal textile"],
];
const catalogue = categories.flatMap(([name, description], group) =>
  Array.from({ length: 6 }, (_, item) => ({
    product_id: id(100 + group * 6 + item),
    category_id: id(group + 1),
    category_name: name,
    name: `Synthetic ${name} ${item + 1}`,
    description: `${description} sample model ${item + 1}`,
    brand: "Fictional brand",
    in_stock: true,
  })),
);
const interactions = [];
const preferences = Array.from({ length: 32 }, (_, buyer) => {
  const a = buyer % 4,
    b = (a + 1) % 4,
    c = (a + 2) % 4;
  const offset = Math.floor(buyer / 4);
  const product = (group, position) => 6 * group + ((position + offset) % 6);
  return {
    early: [
      ...[0, 1, 2, 3].map((i) => product(a, i)),
      ...[0, 1, 2].map((i) => product(b, i)),
      product(c, 0),
    ],
    later: [product(a, 4), product(b, 3)],
  };
});
function view(buyer, product) {
  const p = catalogue[product];
  interactions.push({
    event_id: id(10000 + interactions.length),
    buyer_id: id(1000 + buyer),
    event_type: "view",
    product_id: p.product_id,
    category_id: p.category_id,
    occurred_at: new Date(
      Date.UTC(2026, 0, 1) + interactions.length * 1000,
    ).toISOString(),
  });
}
// All earlier browsing events precede all holdout events; no held-out target is seen in training.
for (const stage of ["early", "later"]) {
  for (let position = 0; position < (stage === "early" ? 8 : 2); position++) {
    preferences.forEach((buyer, index) => view(index, buyer[stage][position]));
  }
}
const data = { catalogue, interactions, ratings: [] };
const snapshot = {
  schema_version: 1,
  mode: "test",
  counts: Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, value.length]),
  ),
  data_sha256: createHash("sha256").update(JSON.stringify(data)).digest("hex"),
  data,
};

async function main() {
  if (process.env.NODE_ENV === "production")
    throw new Error("Run this experiment in a development terminal.");
  console.log(
    "SYNTHETIC ENGINEERING EXPERIMENT — no real users, no database writes",
  );
  const split = splitSnapshot(snapshot);
  const training = prepareALS(split.training);
  assert.ok(training.ready, "Synthetic training thresholds should be met");
  assert.equal(split.trainCount, 256);
  assert.equal(split.testCount, 64);
  assert.equal(split.targets.size, 32);
  for (const [buyer, targets] of split.targets) {
    assert.equal(targets.size, 2);
    assert.ok([...targets].every((p) => !split.seen.get(buyer).has(p)));
  }
  const report = evaluateSnapshot(snapshot);
  assert.equal(report.status, "evaluated");
  assert.equal(report.alsStatus, "trained_on_holdout_prefix");
  assert.equal(report.cohorts.alsEligible, 32);
  const dir = await mkdtemp(join(tmpdir(), "omnishop-synthetic-"));
  const progress = [];
  let trainingProof;
  try {
    const result = await trainALS(dir, training, (iteration, loss) => {
      assert.ok(Number.isFinite(loss) && loss >= 0);
      progress.push({ iteration, loss });
      if (iteration === 1 || iteration % 5 === 0)
        console.log("ALS iteration", iteration, "objective", loss.toFixed(6));
    });
    assert.equal(result.status, "trained");
    assert.equal(result.completed, ALS_CONFIG.iterations);
    const loaded = await loadALS(dir);
    assert.ok(loaded && loaded.signature === training.signature);
    assert.equal(loaded.completed, ALS_CONFIG.iterations);
    const resumed = await trainALS(dir, training);
    assert.equal(resumed.started_at_iteration, ALS_CONFIG.iterations);
    assert.equal(resumed.resumed, true);
    const model = fitContentModel(split.catalogue);
    const rows = split.catalogue.map((p) => ({ ...p, id: p.product_id }));
    let hybridBuyers = 0;
    const fingerprints = new Set();
    for (const buyer of training.users) {
      const signal = collaborativeScores(loaded, buyer);
      assert.ok(signal);
      assert.ok([...signal.scores.values()].every(Number.isFinite));
      const rec = rankBuyer(
        rows,
        model,
        { enabled: true, events: split.history.get(buyer) },
        8,
        signal,
      );
      assert.ok(rec.items.length > 0 && rec.items.length <= 8);
      assert.equal(new Set(rec.items.map((p) => p.id)).size, rec.items.length);
      assert.ok(rec.items.every((p) => !signal.seen.has(p.id)));
      if (rec.method === "hybrid") hybridBuyers++;
      fingerprints.add(rec.items.map((p) => p.id).join(","));
    }
    assert.ok(hybridBuyers > 0);
    assert.ok(fingerprints.size > 1);
    assert.equal(
      rankBuyer(
        rows,
        model,
        { enabled: false, events: split.history.get(training.users[0]) },
        8,
        collaborativeScores(loaded, training.users[0]),
      ).method,
      "recent",
    );
    trainingProof = {
      completedIterations: result.completed,
      checkpointReloaded: true,
      resumeVerified: true,
      hybridBuyers,
      distinctRankingLists: fingerprints.size,
      excludesPreviouslyViewed: true,
      consentOffFallbackVerified: true,
      firstObjective: progress[0].loss,
      lastObjective: progress.at(-1).loss,
    };
  } finally {
    // Synthetic factors only ever exist in a fresh temporary folder; never write into .marketplace-ai.
    await rm(dir, { recursive: true, force: true });
  }
  const results = report.results.filter((x) => x.cohort === "all" && x.k === 8);
  assert.equal(results.length, 4);
  console.log("\nTraining readiness", report.trainingReadiness);
  console.log("\nSYNTHETIC results only — top 8");
  console.table(
    results.map(({ method, precision, recall, ndcg, coverage, p95Ms }) => ({
      method,
      precision: precision.toFixed(4),
      recall: recall.toFixed(4),
      ndcg: ndcg.toFixed(4),
      coverage: coverage.toFixed(4),
      p95Ms: p95Ms.toFixed(3),
    })),
  );
  // Deliberately incompatible with the real evaluation import/Render model format.
  const result = {
    experimentType: "synthetic-engineering-only",
    limitation:
      "Simulated preferences; results cannot establish effectiveness for real users.",
    generatedAt: new Date().toISOString(),
    configuration: {
      buyers: 32,
      products: 24,
      earlyDistinctViewsPerBuyer: 8,
      holdoutViewsPerBuyer: 2,
    },
    trainingProof,
    evaluation: report,
  };
  const outputDir = join(homedir(), ".marketplace-ai-synthetic");
  await mkdir(outputDir, { recursive: true });
  const output = join(outputDir, `synthetic-experiment-${Date.now()}.json`);
  await writeFile(output, JSON.stringify(result, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  console.log(
    "PASS: synthetic training, evaluation, checkpoint reload and ranking verified.",
  );
  console.log("Synthetic aggregate report:", output);
  console.log("No real buyer data, production model or database was changed.");
}
main().catch((error) => {
  console.error("FAIL: synthetic experiment stopped:", error.message);
  process.exitCode = 1;
});
