import React, { useRef, useState } from "react";
import { parseEvaluationReport } from "./evaluation-report.js";
const pct = (x) => `${(100 * x).toFixed(2)}%`;
const names = {
  popularity: "Popularity baseline",
  content: "Content / fallback",
  als: "ALS only",
  hybrid: "Hybrid / fallback",
};
export function AIEvaluation() {
  const [report, setReport] = useState(null),
    [error, setError] = useState(""),
    [k, setK] = useState(8),
    [cohort, setCohort] = useState("all"),
    generation = useRef(0);
  async function open(e) {
    const g = ++generation.current;
    const file = e.target.files?.[0];
    setError("");
    setReport(null);
    if (!file) return;
    try {
      if (file.size > 200000) throw new Error();
      const data = parseEvaluationReport(await file.text());
      if (g === generation.current) setReport(data);
    } catch {
      if (g === generation.current)
        setError(
          "Select a valid aggregate evaluation-test.json file. Raw training data is not accepted.",
        );
    }
  }
  return (
    <section className="buyer-panel ai-evaluation">
      <h2>Offline recommendation evaluation</h2>
      <p className="muted">
        Import the aggregate report produced by the local evaluation script. The
        file is read in this browser only; no report or buyer history is
        uploaded. Offline relevance is measured using future unseen product
        views, not purchases.
      </p>
      <label>
        Aggregate evaluation report
        <input type="file" accept=".json,application/json" onChange={open} />
      </label>
      {error && (
        <p role="alert" className="status">
          {error}
        </p>
      )}
      {!report ? (
        <p className="muted">
          No evaluation report loaded. Results are not estimated.
        </p>
      ) : (
        <>
          <p className="muted">
            Generated {new Date(report.generatedAt).toLocaleString()} ·
            Test-mode catalogue snapshot ·{" "}
            {report.cutoff
              ? `Holdout starts ${new Date(report.cutoff).toLocaleString()}`
              : "No temporal split available"}
          </p>
          <div className="ai-summary-grid">
            {[
              ["Available catalogue", report.available],
              ["Training events", report.trainEvents],
              ["Held-out events", report.testEvents],
              ["Evaluable buyers", report.cohorts.warm + report.cohorts.cold],
              ["ALS-ready buyers (full)", report.readiness.eligibleBuyers],
              [
                "ALS-ready buyers (prefix)",
                report.trainingReadiness.eligibleBuyers,
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value.toLocaleString()}</strong>
              </div>
            ))}
          </div>
          <p>
            Full dataset:{" "}
            {report.readiness.ready
              ? "passes readiness heuristic"
              : "insufficient for collaborative training"}
            . Holdout training: {report.alsStatus.replaceAll("_", " ")}.
          </p>
          {report.status !== "evaluated" ? (
            <p role="status">
              Insufficient unseen held-out product views. No accuracy metrics
              were produced.
            </p>
          ) : (
            <>
              <div className="ai-evaluation-filters">
                <label>
                  Rank cutoff
                  <select
                    value={k}
                    onChange={(e) => setK(Number(e.target.value))}
                  >
                    {[5, 8, 10].map((n) => (
                      <option key={n} value={n}>
                        Top {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Buyer cohort
                  <select
                    value={cohort}
                    onChange={(e) => setCohort(e.target.value)}
                  >
                    <option value="all">All evaluated buyers</option>
                    <option value="warm">With prior activity</option>
                    <option value="cold">No prior activity</option>
                    <option value="alsEligible">ALS-eligible buyers</option>
                  </select>
                </label>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Method</th>
                      <th>Buyers</th>
                      <th>Precision@{k}</th>
                      <th>Recall@{k}</th>
                      <th>NDCG@{k}</th>
                      <th>Coverage</th>
                      <th>p95 ranking</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.results
                      .filter((r) => r.k === k && r.cohort === cohort)
                      .map((r) => (
                        <tr key={r.method}>
                          <th scope="row">{names[r.method]}</th>
                          <td>{r.buyers}</td>
                          <td>{pct(r.precision)}</td>
                          <td>{pct(r.recall)}</td>
                          <td>{pct(r.ndcg)}</td>
                          <td>{pct(r.coverage)}</td>
                          <td>{r.p95Ms.toFixed(2)} ms</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {!report.results.some(
                (r) => r.k === k && r.cohort === cohort,
              ) && <p>No metrics for this cohort.</p>}
            </>
          )}
          <p className="muted small">
            Global chronological split by distinct event timestamps; current
            catalogue availability; previously viewed items excluded. ALS is
            trained only on the earlier events. Offline cold-start uses the
            training-period popularity baseline (the existing live storefront
            uses recent stock). ALS-only may return no items for unknown buyers.
            Ranking time excludes network, database and model training. This
            report is local, imported and not independently authenticated.
          </p>
        </>
      )}
    </section>
  );
}
