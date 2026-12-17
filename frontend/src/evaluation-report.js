import { progressRows } from "./discovery.js";
const instant = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T/.test(value) &&
  Number.isFinite(Date.parse(value));
const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const fraction = (n) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
export function parseEvaluationReport(text) {
  if (typeof text !== "string" || text.length > 200000)
    throw new Error("Report is too large.");
  const r = JSON.parse(text);
  if (
    r?.schemaVersion !== 1 ||
    r.mode !== "test" ||
    r.protocol !== "chronological-global-80-20" ||
    !["evaluated", "insufficient_data"].includes(r.status) ||
    !instant(r.generatedAt) ||
    !(r.cutoff === null || instant(r.cutoff)) ||
    !["catalogue", "available", "trainEvents", "testEvents"].every((k) =>
      integer(r[k]),
    ) ||
    r.available > r.catalogue ||
    !["warm", "cold", "alsEligible"].every((k) => integer(r.cohorts?.[k])) ||
    r.cohorts.alsEligible > r.cohorts.warm ||
    r.cohorts.warm + r.cohorts.cold > r.testEvents ||
    (r.status === "evaluated" &&
      (!r.cutoff || !r.trainEvents || !r.testEvents || !r.available)) ||
    "data" in r ||
    "interactions" in r ||
    "users" in r ||
    "ratings" in r ||
    !Array.isArray(r.results) ||
    r.results.length > 48
  )
    throw new Error("Invalid evaluation report.");
  const seen = new Set();
  const results = r.results.map((x) => {
    if (
      !["popularity", "content", "als", "hybrid"].includes(x?.method) ||
      !["all", "warm", "cold", "alsEligible"].includes(x.cohort) ||
      ![5, 8, 10].includes(x.k) ||
      !integer(x.buyers) ||
      !x.buyers ||
      !["precision", "recall", "ndcg", "coverage"].every((k) =>
        fraction(x[k]),
      ) ||
      !Number.isFinite(x.p95Ms) ||
      x.p95Ms < 0
    )
      throw new Error("Invalid evaluation metric.");
    const key = `${x.method}:${x.cohort}:${x.k}`;
    if (seen.has(key)) throw new Error("Duplicate metric.");
    seen.add(key);
    const expected =
      x.cohort === "all"
        ? r.cohorts.warm + r.cohorts.cold
        : r.cohorts[x.cohort];
    if (x.buyers !== expected) throw new Error("Inconsistent cohort count.");
    return Object.fromEntries(
      [
        "method",
        "cohort",
        "k",
        "buyers",
        "precision",
        "recall",
        "ndcg",
        "coverage",
        "p95Ms",
      ].map((k) => [k, x[k]]),
    );
  });
  if ((r.status === "evaluated") !== Boolean(results.length))
    throw new Error("Inconsistent evaluation status.");
  const readiness = (x) => {
    if (
      typeof x?.ready !== "boolean" ||
      !["eligibleBuyers", "sharedProducts", "distinctPairs"].every((k) =>
        integer(x[k]),
      )
    )
      throw new Error("Invalid readiness result.");
    if (x.mode !== undefined && x.mode !== "test")
      throw new Error("Incorrect report scope");
    let minimums;
    if (x.minimums !== undefined) {
      const rows = progressRows(x);
      if (
        !rows.length ||
        !integer(x.minimums.distinctProductsPerBuyer) ||
        !x.minimums.distinctProductsPerBuyer ||
        rows.every((row) => row.remaining === 0) !== x.ready
      )
        throw new Error("Inconsistent readiness");
      const {
        buyers,
        distinctProductsPerBuyer,
        sharedProducts,
        distinctPairs,
      } = x.minimums;
      minimums = {
        buyers,
        distinctProductsPerBuyer,
        sharedProducts,
        distinctPairs,
      };
    }
    return {
      minimums,
      ready: x.ready,
      eligibleBuyers: x.eligibleBuyers,
      sharedProducts: x.sharedProducts,
      distinctPairs: x.distinctPairs,
    };
  };
  if (
    ![
      "not_trained",
      "trained_on_holdout_prefix",
      "evaluation_capacity_limit",
      "insufficient_data",
      "development_capacity_limit",
    ].includes(r.alsStatus)
  )
    throw new Error("Invalid training status.");
  const full = readiness(r.readiness),
    training = readiness(r.trainingReadiness);
  if (
    ["eligibleBuyers", "distinctPairs", "sharedProducts"].some(
      (key) => training[key] > full[key],
    ) ||
    (training.minimums &&
      full.minimums &&
      JSON.stringify(training.minimums) !== JSON.stringify(full.minimums)) ||
    (r.alsStatus === "trained_on_holdout_prefix" && !training.ready) ||
    (r.alsStatus !== "trained_on_holdout_prefix" &&
      (r.cohorts.alsEligible ||
        results.some((x) => ["als", "hybrid"].includes(x.method))))
  )
    throw new Error("Inconsistent training report");
  return {
    status: r.status,
    generatedAt: r.generatedAt,
    cutoff: r.cutoff,
    catalogue: r.catalogue,
    available: r.available,
    trainEvents: r.trainEvents,
    testEvents: r.testEvents,
    cohorts: {
      warm: r.cohorts.warm,
      cold: r.cohorts.cold,
      alsEligible: r.cohorts.alsEligible,
    },
    alsStatus: r.alsStatus,
    readiness: full,
    trainingReadiness: training,
    results,
  };
}
