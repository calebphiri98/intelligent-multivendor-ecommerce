import React, { useRef, useState } from "react";
import { Progress } from "./Readiness.jsx";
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
  const upload = useRef(null);
  function clear() {
    generation.current++;
    upload.current.value = "";
    setError("");
    setReport(null);
  }
  async function open(e) {
    const g = ++generation.current;
    const file = e.target.files?.[0];
    setError("");
    setReport(null);
    if (!file) return;
    try {
      if (file.size > 200000) throw new Error();
      const data = parseEvaluationReport(await file.text());
      if (g === generation.current) {
        setReport(data);
        setCohort("all");
        setK(
          data.results.some((row) => row.k === 8)
            ? 8
            : (data.results[0]?.k ?? 8),
        );
      }
    } catch {
      if (g === generation.current)
        setError(
          "Select a valid aggregate evaluation-test.json file. Raw training data is not accepted.",
        );
    }
  }
  return (
    <section className="buyer-panel ai-evaluation">
      <div className="ai-head">
        <div>
          <span className="omni-kicker">Ranking quality</span>
          <h2>Offline recommendation evaluation</h2>
        </div>
        {(report || error) && (
          <button type="button" className="secondary" onClick={clear}>
            Clear report
          </button>
        )}
      </div>
      <p className="muted">
        Choose evaluation-test.json to compare recommendations with later views
        of unseen products. Your file stays in this tab.
      </p>
      <label>
        Aggregate evaluation report
        <input
          ref={upload}
          type="file"
          accept=".json,application/json"
          onChange={open}
        />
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
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value.toLocaleString()}</strong>
              </div>
            ))}
          </div>
          <details className="ai-breakdown">
            <summary>Training data in this report</summary>
            <h3>Full snapshot</h3>
            <Progress data={report.readiness} />
            <h3>Earlier events used to train the model</h3>
            <Progress data={report.trainingReadiness} />
            <p>ALS status · {report.alsStatus.replaceAll("_", " ")}</p>
          </details>
          {report.status === "evaluated" &&
            report.cohorts.warm + report.cohorts.cold === 1 && (
              <p className="ai-warning" role="status">
                Only one buyer was evaluated. Use these results to check the
                workflow. More buyers are needed to compare ranking quality.
              </p>
            )}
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
              <div
                className="table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Offline ranking results"
              >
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
            The split uses the earliest 80% of distinct timestamps for training.
            Previously viewed items are excluded. Offline popularity uses
            earlier views. Storefront popularity uses the last 30 days. Ranking
            time excludes network, database and training time. This imported
            report is unverified.
          </p>
        </>
      )}
    </section>
  );
}
