import React from "react";
import { progressRows } from "./discovery.js";

export function Progress({ data }) {
  const rows = progressRows(data);
  if (!rows.length) return <p>Target counts are missing from this report.</p>;
  return (
    <div className="ai-progress">
      {rows.map(({ name, value, target, remaining }) => (
        <div key={name}>
          <span>{name}</span>
          <strong>
            {value.toLocaleString()} <small>/ {target.toLocaleString()}</small>
          </strong>
          <progress
            aria-label={name}
            value={Math.min(value, target)}
            max={target}
          />
          <small>
            {remaining
              ? remaining.toLocaleString() + " more needed"
              : "Target reached"}
          </small>
        </div>
      ))}
    </div>
  );
}

export function Readiness({ data }) {
  return (
    <section
      className="buyer-panel readiness-panel"
      aria-labelledby="readiness-title"
    >
      <div className="ai-head">
        <div>
          <span className="omni-kicker">
            {data.mode === "live" ? "Live data" : "Test data"} · Current
            snapshot
          </span>
          <h2 id="readiness-title">Collaborative filtering</h2>
        </div>
        <span className={data.ready ? "ai-state is-ready" : "ai-state"}>
          {data.ready ? "Data targets met" : "Collecting activity"}
        </span>
      </div>
      <Progress data={data} />
      <p>
        {data.ready
          ? "The full dataset meets the minimums. Run the offline evaluation to check the earlier training period separately."
          : "Content recommendations remain available while the model gathers enough data from consenting buyers."}
      </p>
      <details>
        <summary>How these counts work</summary>
        <p>
          {data.buyersWithViews.toLocaleString()} buyers have recorded views. A
          buyer qualifies after viewing {data.minimums.distinctProductsPerBuyer}{" "}
          different published products. A shared product has at least two
          eligible viewers. Repeat views count once per buyer and product.
        </p>
        <p>Meeting these targets alone does not train or activate a model.</p>
        <p className="muted small">
          Updated{" "}
          {new Date(data.asOf).toLocaleString("en-MW", {
            timeZone: "Africa/Blantyre",
          })}{" "}
          CAT
        </p>
      </details>
    </section>
  );
}
