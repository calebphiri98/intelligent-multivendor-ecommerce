import React from "react";
import { Link } from "react-router-dom";
import { money } from "./api.js";
import "./admin-dashboard.css";

const display = (value) => String(value).replaceAll("_", " ");
function Breakdown({ title, values }) {
  const rows = Object.entries(values || {}).sort(
    (a, b) => Number(b[1]) - Number(a[1]),
  );
  const total = rows.reduce((sum, [, n]) => sum + Number(n), 0);
  return (
    <article className="ad-card">
      <div className="ad-heading">
        <h3>{title}</h3>
        <strong>{total.toLocaleString()}</strong>
      </div>
      {rows.length ? (
        <ul className="ad-breakdown">
          {rows.map(([key, n]) => (
            <li key={key}>
              <div>
                <span>{display(key)}</span>
                <b>{n}</b>
              </div>
              <div className="ad-track" aria-hidden="true">
                <i
                  style={{
                    width: (total ? (Number(n) / total) * 100 : 0) + "%",
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ad-empty">No records in this breakdown.</p>
      )}
    </article>
  );
}
function SalesTrend({ rows }) {
  const amount = (x) => Math.max(0, Number(x.amount) || 0);
  const max = Math.max(0, ...rows.map(amount));
  return (
    <article className="ad-card ad-trend">
      <div className="ad-heading">
        <div>
          <h2>Sales trend</h2>
          <p>Verified paid receipts by period</p>
        </div>
      </div>
      {!rows.length ? (
        <p className="ad-empty">No periods available.</p>
      ) : (
        <>
          {max === 0 ? (
            <p className="ad-empty">No verified paid sales in this period.</p>
          ) : (
            <div className="ad-chart" aria-hidden="true">
              <div className="ad-axis">
                <span>{money(max)}</span>
                <span>{money(max / 2)}</span>
                <span>{money(0)}</span>
              </div>
              <div className="ad-plot">
                <div className="ad-bars">
                  {rows.map((x) => (
                    <div
                      key={x.period}
                      className="ad-bar-cell"
                      title={
                        x.period +
                        ": " +
                        money(x.amount) +
                        " · " +
                        x.orders +
                        " orders"
                      }
                    >
                      <i style={{ height: (amount(x) / max) * 100 + "%" }} />
                    </div>
                  ))}
                </div>
                <div className="ad-dates">
                  <span>{rows[0].period}</span>
                  <span>{rows.at(-1).period}</span>
                </div>
              </div>
            </div>
          )}
          <details className="ad-details">
            <summary>View sales data ({rows.length} periods)</summary>
            <div className="ad-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>Orders</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.period}>
                      <td>{x.period}</td>
                      <td>{x.orders}</td>
                      <td>{money(x.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </article>
  );
}
function Ranking({ title, rows, getKey, getName, getValue, getDetail }) {
  return (
    <article className="ad-card">
      <h3>{title}</h3>
      {rows.length ? (
        <ol className="ad-ranked">
          {rows.map((x) => (
            <li key={getKey(x)}>
              <span className="ad-name">
                {getName(x)}
                {getDetail && <small>{getDetail(x)}</small>}
              </span>
              <strong>{money(getValue(x))}</strong>
            </li>
          ))}
        </ol>
      ) : (
        <p className="ad-empty">No paid sales in this period.</p>
      )}
    </article>
  );
}
export function AdminReportDashboard({ data: d }) {
  const current = d.current;
  return (
    <div className="ad-dashboard">
      <p className="notice">
        {d.mode === "test" ? "Sandbox report — no real money." : "Live report"}{" "}
        · {d.from} to {d.to}. Verified payments are not payouts or profit.
        Current catalogue and inventory snapshots are not mode-specific.
      </p>
      <div className="seller-metrics">
        {[
          ["Verified paid receipts", money(d.financial.amount)],
          ["Paid orders", d.financial.orders],
          ["Units sold", d.financial.units],
          ["Low-stock SKUs", current.lowStockCount],
        ].map(([n, v]) => (
          <div key={n} className="buyer-panel">
            <span className="muted">{n}</span>
            <h2>{v}</h2>
          </div>
        ))}
      </div>
      <SalesTrend rows={d.salesTrend || []} />
      <section className="ad-section" aria-label="Marketplace activity">
        <h2>Marketplace activity</h2>
        <div className="ad-grid">
          <Breakdown
            title="Paid order groups"
            values={d.paidOrderGroupsByStatus}
          />
          <Breakdown
            title="Sellers by status"
            values={current.sellersByStatus}
          />
          <Breakdown
            title="Active accounts by role"
            values={current.activeAccountsByRole}
          />
          <Breakdown
            title="Support by status"
            values={current.supportByStatus}
          />
          <Breakdown
            title="Products by status"
            values={current.productsByStatus}
          />
        </div>
      </section>
      <section className="ad-section" aria-label="Sales leaders">
        <h2>Sales leaders</h2>
        <div className="ad-grid">
          <Ranking
            title="Top products"
            rows={d.topProducts || []}
            getKey={(x) => x.productId}
            getName={(x) => x.name}
            getValue={(x) => x.itemValue}
            getDetail={(x) => x.units + " units"}
          />
          <Ranking
            title="Top sellers"
            rows={d.topSellers || []}
            getKey={(x) => x.sellerId}
            getName={(x) => (
              <Link to={"/admin/sellers/" + x.sellerId}>{x.name}</Link>
            )}
            getValue={(x) => x.allocatedValue}
            getDetail={() => "Allocated value"}
          />
          <Ranking
            title="Top categories"
            rows={d.topCategories || []}
            getKey={(x) => x.categoryId}
            getName={(x) => x.name}
            getValue={(x) => x.itemValue}
            getDetail={(x) => x.units + " units"}
          />
        </div>
      </section>
      <section className="ad-card">
        <div className="ad-heading">
          <h2>Low stock</h2>
          <span className="ad-stock-label">{current.lowStockCount} SKUs</span>
        </div>
        {current.lowStockItems?.length ? (
          <div className="ad-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU</th>
                  <th>Remaining</th>
                </tr>
              </thead>
              <tbody>
                {current.lowStockItems.map((x) => (
                  <tr key={x.skuId}>
                    <td>
                      <Link to={"/admin/products/" + x.productId}>
                        {x.name}
                      </Link>
                    </td>
                    <td>{x.skuCode}</td>
                    <td>
                      <span className="ad-stock-label">{x.stock}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ad-empty">No low-stock items.</p>
        )}
      </section>
    </div>
  );
}
