import test from "node:test";
import assert from "node:assert/strict";
import { parseEvaluationReport } from "../src/evaluation-report.js";
const readiness = {
  ready: false,
  eligibleBuyers: 0,
  sharedProducts: 0,
  distinctPairs: 0,
};
const report = {
  schemaVersion: 1,
  mode: "test",
  protocol: "chronological-global-80-20",
  generatedAt: "2026-01-01T00:00:00Z",
  cutoff: "2026-01-01T00:00:00Z",
  catalogue: 8,
  available: 7,
  trainEvents: 5,
  testEvents: 2,
  cohorts: { warm: 1, cold: 0, alsEligible: 0 },
  status: "evaluated",
  alsStatus: "insufficient_data",
  readiness,
  trainingReadiness: readiness,
  results: [
    {
      method: "content",
      cohort: "all",
      k: 5,
      buyers: 1,
      precision: 0.2,
      recall: 1,
      ndcg: 0.5,
      coverage: 0.2,
      p95Ms: 2,
    },
  ],
};
test("aggregate evaluation report renders validated values and drops unknown fields", () => {
  const r = parseEvaluationReport(
    JSON.stringify({ ...report, raw: ["private"] }),
  );
  assert.equal(r.results[0].recall, 1);
  assert.equal(r.raw, undefined);
});
test("rejects live/raw reports, out of range metrics and inconsistent cohorts", () => {
  for (const bad of [
    { ...report, mode: "live" },
    { data: { interactions: [] } },
    { ...report, results: [{ ...report.results[0], precision: 1.5 }] },
    { ...report, results: [{ ...report.results[0], buyers: 2 }] },
    { ...report, results: [report.results[0], report.results[0]] },
  ])
    assert.throws(() => parseEvaluationReport(JSON.stringify(bad)));
});
test("insufficient data remains an explicit empty result", () => {
  assert.deepEqual(
    parseEvaluationReport(
      JSON.stringify({
        ...report,
        status: "insufficient_data",
        results: [],
        alsStatus: "not_trained",
      }),
    ).results,
    [],
  );
});
