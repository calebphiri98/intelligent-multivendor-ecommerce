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
    !Number.isFinite(Date.parse(r.generatedAt)) ||
    !(r.cutoff === null || Number.isFinite(Date.parse(r.cutoff))) ||
    !["catalogue", "available", "trainEvents", "testEvents"].every((k) =>
      integer(r[k]),
    ) ||
    r.available > r.catalogue ||
    !["warm", "cold", "alsEligible"].every((k) => integer(r.cohorts?.[k])) ||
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
    return {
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
    readiness: readiness(r.readiness),
    trainingReadiness: readiness(r.trainingReadiness),
    results,
  };
}
