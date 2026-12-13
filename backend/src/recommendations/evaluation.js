import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { readCatalogue, fitContentModel } from "./content-model.js";
import { collaborativeReadiness } from "./readiness.js";
import {
  ALS_CONFIG,
  prepareALS,
  initialModel,
  iterateALS,
  collaborativeScores,
} from "./als-model.js";
import { rankBuyer } from "./serving.js";
const digest = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const KS = [5, 8, 10];
export function splitSnapshot(snapshot) {
  const catalogue = readCatalogue(snapshot, "test");
  if (catalogue.length > 2000 || snapshot.data.interactions.length > 100000)
    throw new Error("Evaluation capacity exceeded");
  const known = new Set(catalogue.map((p) => p.product_id));
  const available = new Set(
    catalogue.filter((p) => p.in_stock).map((p) => p.product_id),
  );
  const events = snapshot.data.interactions.filter((e) =>
    ["view", "search"].includes(e.event_type),
  );
  for (const e of events)
    if (
      !Number.isFinite(Date.parse(e.occurred_at)) ||
      typeof e.buyer_id !== "string" ||
      !e.buyer_id
    )
      throw new Error("Invalid event time or buyer");
  const times = [...new Set(events.map((e) => Date.parse(e.occurred_at)))].sort(
    (a, b) => a - b,
  );
  const cutoff =
    times.length > 1
      ? times[Math.min(times.length - 1, Math.floor(times.length * 0.8))]
      : null;
  const train =
    cutoff === null
      ? []
      : events.filter((e) => Date.parse(e.occurred_at) < cutoff);
  const future =
    cutoff === null
      ? []
      : events.filter((e) => Date.parse(e.occurred_at) >= cutoff);
  const history = new Map(),
    seen = new Map(),
    targets = new Map();
  for (const e of train) {
    if (!history.has(e.buyer_id)) history.set(e.buyer_id, []);
    history.get(e.buyer_id).push(e);
    if (e.event_type === "view" && known.has(e.product_id)) {
      if (!seen.has(e.buyer_id)) seen.set(e.buyer_id, new Set());
      seen.get(e.buyer_id).add(e.product_id);
    }
  }
  for (const e of future)
    if (
      e.event_type === "view" &&
      available.has(e.product_id) &&
      !seen.get(e.buyer_id)?.has(e.product_id)
    ) {
      if (!targets.has(e.buyer_id)) targets.set(e.buyer_id, new Set());
      targets.get(e.buyer_id).add(e.product_id);
    }
  const data = {
    catalogue: snapshot.data.catalogue,
    interactions: train,
    ratings: [],
  };
  const training = {
    ...snapshot,
    counts: Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, v.length]),
    ),
    data_sha256: digest(data),
    data,
  };
  return {
    catalogue,
    available,
    training,
    history,
    seen,
    targets,
    cutoff,
    trainCount: train.length,
    testCount: future.length,
  };
}
export function rankingMetrics(ids, targets, k) {
  const ranked = [...new Set(ids)].slice(0, k);
  let hits = 0,
    dcg = 0;
  ranked.forEach((id, i) => {
    if (targets.has(id)) {
      hits++;
      dcg += 1 / Math.log2(i + 2);
    }
  });
  const ideal = Array.from(
    { length: Math.min(k, targets.size) },
    (_, i) => 1 / Math.log2(i + 2),
  ).reduce((a, b) => a + b, 0);
  return {
    precision: hits / k,
    recall: targets.size ? hits / targets.size : 0,
    ndcg: ideal ? dcg / ideal : 0,
  };
}
export function evaluateSnapshot(
  snapshot,
  { clock = () => performance.now() } = {},
) {
  const s = splitSnapshot(snapshot),
    readiness = collaborativeReadiness(snapshot),
    trainingReadiness = collaborativeReadiness(s.training);
  const report = {
    schemaVersion: 1,
    mode: "test",
    protocol: "chronological-global-80-20",
    generatedAt: new Date().toISOString(),
    cutoff: s.cutoff === null ? null : new Date(s.cutoff).toISOString(),
    catalogue: s.catalogue.length,
    available: s.available.size,
    trainEvents: s.trainCount,
    testEvents: s.testCount,
    readiness,
    trainingReadiness,
    cohorts: { warm: 0, cold: 0, alsEligible: 0 },
    status: "insufficient_data",
    alsStatus: "not_trained",
    results: [],
  };
  if (!s.targets.size || !s.trainCount) return report;
  if (s.targets.size > 2000)
    throw new Error("Evaluation buyer capacity exceeded");
  const rows = s.catalogue.map((p) => ({ ...p, id: p.product_id }));
  const model = fitContentModel(s.catalogue);
  const popular = new Map();
  for (const ids of s.seen.values())
    for (const id of ids) popular.set(id, (popular.get(id) || 0) + 1);
  const popularity = rows
    .filter((p) => p.in_stock)
    .sort(
      (a, b) =>
        (popular.get(b.id) || 0) - (popular.get(a.id) || 0) ||
        compare(a.id, b.id),
    );
  const data = prepareALS(s.training);
  let als = null;
  if (data.ready && data.users.length <= 500 && data.items.length <= 500) {
    als = initialModel(data);
    while (als.completed < ALS_CONFIG.iterations) als = iterateALS(als, data);
    report.alsStatus = "trained_on_holdout_prefix";
  } else
    report.alsStatus = data.ready ? "evaluation_capacity_limit" : data.reason;
  const names = als
    ? ["popularity", "content", "als", "hybrid"]
    : ["popularity", "content"];
  const sums = new Map();
  function record(name, cohort, ids, targets, elapsed) {
    for (const k of KS) {
      const key = `${name}:${cohort}:${k}`;
      if (!sums.has(key))
        sums.set(key, {
          method: name,
          cohort,
          k,
          buyers: 0,
          precision: 0,
          recall: 0,
          ndcg: 0,
          covered: new Set(),
          latencies: [],
        });
      const a = sums.get(key),
        m = rankingMetrics(ids, targets, k);
      a.buyers++;
      for (const metric of ["precision", "recall", "ndcg"])
        a[metric] += m[metric];
      ids.slice(0, k).forEach((id) => a.covered.add(id));
      a.latencies.push(elapsed);
    }
  }
  for (const [buyer, targets] of s.targets) {
    const seen = s.seen.get(buyer) || new Set();
    const history = (s.history.get(buyer) || [])
      .slice()
      .sort(
        (a, b) =>
          Date.parse(b.occurred_at) - Date.parse(a.occurred_at) ||
          compare(String(b.event_id), String(a.event_id)),
      )
      .slice(0, 200);
    const cohort = history.length ? "warm" : "cold";
    report.cohorts[cohort]++;
    const signalStart = clock();
    const signal = als ? collaborativeScores(als, buyer) : null;
    const signalMs = als ? Math.max(0, clock() - signalStart) : 0;
    if (signal) report.cohorts.alsEligible++;
    const eligible = popularity.filter((r) => !seen.has(r.id));
    const interests = { enabled: true, events: history };
    const methods = {
      popularity: () =>
        popularity
          .filter((p) => !seen.has(p.id))
          .slice(0, 10)
          .map((p) => p.id),
      content: () =>
        rankBuyer(eligible, model, interests, 10).items.map((p) => p.id),
      als: () =>
        signal
          ? [...signal.scores]
              .filter(([id]) => s.available.has(id) && !seen.has(id))
              .sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))
              .slice(0, 10)
              .map(([id]) => id)
          : [],
      hybrid: () =>
        rankBuyer(eligible, model, interests, 10, signal).items.map(
          (p) => p.id,
        ),
    };
    for (const name of names) {
      const start = clock(),
        ids = methods[name](),
        elapsed =
          Math.max(0, clock() - start) +
          (["als", "hybrid"].includes(name) ? signalMs : 0);
      record(name, "all", ids, targets, elapsed);
      record(name, cohort, ids, targets, elapsed);
      if (signal) record(name, "alsEligible", ids, targets, elapsed);
    }
  }
  report.status = "evaluated";
  report.results = [...sums.values()].map(({ covered, latencies, ...a }) => ({
    ...a,
    precision: Math.min(1, a.precision / a.buyers),
    recall: Math.min(1, a.recall / a.buyers),
    ndcg: Math.min(1, a.ndcg / a.buyers),
    coverage: s.available.size ? covered.size / s.available.size : 0,
    p95Ms: latencies.sort((a, b) => a - b)[
      Math.ceil(latencies.length * 0.95) - 1
    ],
  }));
  return report;
}
