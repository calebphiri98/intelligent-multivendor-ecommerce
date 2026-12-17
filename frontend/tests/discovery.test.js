import test from "node:test";
import assert from "node:assert/strict";
import {
  progressRows,
  publicDuringRestore,
  sandboxCategory,
} from "../src/discovery.js";
import { parseEvaluationReport } from "../src/evaluation-report.js";
const readiness = {
  mode: "test",
  buyersWithViews: 1,
  eligibleBuyers: 1,
  sharedProducts: 0,
  distinctPairs: 9,
  ready: false,
  minimums: {
    buyers: 20,
    distinctProductsPerBuyer: 5,
    sharedProducts: 20,
    distinctPairs: 100,
  },
};
const report = {
  schemaVersion: 1,
  mode: "test",
  protocol: "chronological-global-80-20",
  generatedAt: "2026-12-13T21:26:04.598Z",
  cutoff: "2026-12-13T21:25:07.702Z",
  trainEvents: 11,
  testEvents: 3,
  catalogue: 24,
  available: 24,
  readiness,
  trainingReadiness: { ...readiness, distinctPairs: 6 },
  cohorts: { warm: 1, cold: 0, alsEligible: 0 },
  status: "evaluated",
  alsStatus: "insufficient_data",
  results: [
    {
      method: "content",
      cohort: "all",
      k: 8,
      buyers: 1,
      precision: 0.25,
      recall: 2 / 3,
      ndcg: 0.35,
      coverage: 1 / 3,
      p95Ms: 1.69,
    },
  ],
};
const parse = (value) => parseEvaluationReport(JSON.stringify(value));
test("single-buyer report shows different gaps for all events and earlier training events", () => {
  const r = parse(report);
  assert.deepEqual(
    progressRows(r.readiness).map((x) => x.remaining),
    [19, 20, 91],
  );
  assert.deepEqual(
    progressRows(r.trainingReadiness).map((x) => x.remaining),
    [19, 20, 94],
  );
});
test("minimums are validated and exceeding a target never shows a negative gap", () => {
  assert.equal(
    progressRows({ ...readiness, distinctPairs: 123 })[2].remaining,
    0,
  );
  assert.deepEqual(progressRows({}), []);
  for (const n of [-1, 2.3, "5", NaN])
    assert.throws(() => progressRows({ ...readiness, eligibleBuyers: n }));
});
test("report import refuses invalid scopes, raw records and impossible readiness or training claims", () => {
  for (const extra of [
    { users: [] },
    { interactions: [] },
    { generatedAt: "invalid" },
    { available: 25 },
    { trainingReadiness: { ...readiness, mode: "live" } },
    { readiness: { ...readiness, ready: true } },
    { trainingReadiness: { ...readiness, distinctPairs: 10 } },
    {
      trainingReadiness: {
        ...readiness,
        minimums: { ...readiness.minimums, buyers: 99 },
      },
    },
    { alsStatus: "trained_on_holdout_prefix" },
    { results: [{ ...report.results[0], method: "hybrid" }] },
  ])
    assert.throws(() => parse({ ...report, ...extra }));
});
test("sandbox action only appears for a matching active single-product root category", () => {
  const item = {
    slug: "paychangu-test-f0e115ac",
    name: "PayChangu test f0e115ac",
    active: true,
    product_count: 1,
    parent_id: null,
  };
  assert.ok(sandboxCategory(item));
  for (const more of [
    { active: false },
    { name: "Real category" },
    { product_count: 2 },
    { product_count: 0 },
    { parent_id: 2 },
    { slug: "paychangu-test-copy" },
  ])
    assert.equal(sandboxCategory({ ...item, ...more }), false);
});
test("only public storefront routes may render while a session is restoring", () => {
  for (const path of [
    "/",
    "/shop",
    "/product/00000000-0000-4000-a000-000000000000",
  ])
    assert.ok(publicDuringRestore(path));
  for (const path of [
    "/login",
    "/admin/buyers",
    "/admin",
    "/seller",
    "/account",
    "/cart",
    "/shop/private",
    "/product/" + "-".repeat(36),
  ])
    assert.equal(publicDuringRestore(path), false);
});
