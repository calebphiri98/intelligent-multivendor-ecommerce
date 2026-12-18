import { ManagementDirectory } from "./ManagementDirectory.jsx";
import { ManagementTable, StatusBadge } from "./ManagementTable.jsx";
import { WorkspaceNavigation } from "./WorkspaceNavigation.jsx";
import { Readiness } from "./Readiness.jsx";
import { sandboxCategory } from "./discovery.js";
import { AIEvaluation } from "./AIEvaluation.jsx";
import { AccountSecurity } from "./AccountSecurity.jsx";
import React, { useEffect, useRef, useState } from "react";
import {
  Routes,
  Route,
  Link,
  NavLink,
  Navigate,
  useParams,
} from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { request, roleHome, money } from "./api.js";
import { pagePath } from "./account.js";
import {
  sellerActions,
  productActions,
  reviewActions,
  supportActions,
  moderationPayload,
  reviewModeration,
  supportUpdate,
  categoryEdit,
  adminNext,
  adminFulfilment,
} from "./admin.js";
const enc = encodeURIComponent,
  values = (e) => Object.fromEntries(new FormData(e.currentTarget)),
  date = (v) =>
    v
      ? new Date(v).toLocaleString("en-MW", { timeZone: "Africa/Blantyre" })
      : "—",
  label = (v) => String(v ?? "Unknown").replaceAll("_", " ");
function useRead(path, publicRead = false) {
  const { authenticated, user } = useAuth(),
    fn = useRef(authenticated);
  fn.current = authenticated;
  const [n, bump] = useState(0),
    [s, set] = useState({ loading: true });
  useEffect(() => {
    const c = new AbortController();
    set({ loading: true });
    (publicRead
      ? request(path, { signal: c.signal })
      : fn.current(path, { signal: c.signal })
    )
      .then((data) => {
        if (!c.signal.aborted) set({ data });
      })
      .catch((e) => {
        if (!c.signal.aborted) set({ error: e.message });
      });
    return () => c.abort();
  }, [path, n, user?.id, publicRead]);
  return { ...s, reload: () => bump((x) => x + 1) };
}
function Read({ s, children }) {
  return s.loading ? (
    <p className="status" role="status">
      Loading…
    </p>
  ) : s.error ? (
    <div className="status" role="alert">
      <p>{s.error}</p>
      <button className="secondary" onClick={s.reload}>
        Retry
      </button>
    </div>
  ) : (
    children(s.data)
  );
}
function useAction() {
  const { authenticated } = useAuth(),
    lock = useRef(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function run(path, body, after, method = "POST", extra = {}) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await authenticated(path, {
        method,
        body: typeof body === "function" ? body() : body,
        ...extra,
      });
      setNotice(
        data?.cleanupPending
          ? "Saved. Storage cleanup is pending."
          : "Saved successfully.",
      );
      after?.(data);
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { run, busy, error, notice, clearError: () => setError("") };
}
function Feedback({ a }) {
  return (
    <>
      {a.error && (
        <p className="error" role="alert">
          {a.error}
        </p>
      )}
      {a.notice && (
        <p className="notice" role="status">
          {a.notice}
        </p>
      )}
    </>
  );
}
function Pager({ offset, setOffset, more }) {
  return (
    <div className="pagination">
      <button
        className="secondary"
        disabled={!offset}
        onClick={() => setOffset((x) => Math.max(0, x - 20))}
      >
        Previous
      </button>
      <span>Page {offset / 20 + 1}</span>
      <button
        className="secondary"
        disabled={!more}
        onClick={() => setOffset((x) => x + 20)}
      >
        Next
      </button>
    </div>
  );
}
function Field({
  name,
  title,
  initial = "",
  required = true,
  type = "text",
  maxLength = 240,
  ...props
}) {
  return (
    <label>
      {title}
      <input
        name={name}
        defaultValue={initial ?? ""}
        required={required}
        type={type}
        maxLength={maxLength}
        {...props}
      />
    </label>
  );
}
function Report({ overview = false }) {
  const [filters, setFilters] = useState({}),
    s = useRead("/admin/reports/summary?" + new URLSearchParams(filters));
  return (
    <>
      <h1>{overview ? "Administrator overview" : "Sales reports"}</h1>
      <form
        className="buyer-panel buyer-form seller-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setFilters(
            Object.fromEntries(
              Object.entries(values(e)).filter(([, v]) => v !== ""),
            ),
          );
        }}
      >
        <Field name="from" title="From" type="date" required={false} />
        <Field name="to" title="To" type="date" required={false} />
        <label>
          Group by
          <select name="bucket">
            {["day", "week", "month", "year"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <Field
          name="lowStock"
          title="Low stock threshold"
          type="number"
          min="0"
          max="1000"
          initial="5"
        />
        <button className="primary">Apply</button>
      </form>
      <Read s={s}>
        {(d) => (
          <>
            <p className="notice">
              {d.mode === "test"
                ? "Sandbox report — no real money."
                : "Live report"}{" "}
              · {d.from} to {d.to}. Verified payments are not payouts or profit.
              Current catalogue and inventory snapshots are not mode-specific.
            </p>
            <div className="seller-metrics">
              {[
                ["Verified paid receipts", money(d.financial.amount)],
                ["Paid orders", d.financial.orders],
                ["Units sold", d.financial.units],
                ["Low-stock SKUs", d.current.lowStockCount],
              ].map(([n, v]) => (
                <div key={n} className="buyer-panel">
                  <span className="muted">{n}</span>
                  <h2>{v}</h2>
                </div>
              ))}
            </div>
            <div className="buyer-panel">
              <h2>Paid order groups</h2>
              {Object.entries(d.paidOrderGroupsByStatus || {}).map(([k, v]) => (
                <p key={k}>
                  {label(k)}: {v}
                </p>
              ))}
              <h2>Sellers by status</h2>
              {Object.entries(d.current.sellersByStatus || {}).map(([k, v]) => (
                <p key={k}>
                  {label(k)}: {v}
                </p>
              ))}
              <h2>Active accounts by role</h2>
              {Object.entries(d.current.activeAccountsByRole || {}).map(
                ([k, v]) => (
                  <p key={k}>
                    {label(k)}: {v}
                  </p>
                ),
              )}
              <h2>Support by status</h2>
              {Object.entries(d.current.supportByStatus || {}).map(([k, v]) => (
                <p key={k}>
                  {label(k)}: {v}
                </p>
              ))}
              <h2>Products by status</h2>
              {Object.entries(d.current.productsByStatus || {}).map(
                ([k, v]) => (
                  <p key={k}>
                    {label(k)}: {v}
                  </p>
                ),
              )}
            </div>
            <div className="buyer-panel">
              <h2>Sales trend</h2>
              <div className="seller-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Orders</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.salesTrend.map((x) => (
                      <tr key={x.period}>
                        <td>{x.period}</td>
                        <td>{x.orders}</td>
                        <td>{money(x.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="buyer-panel">
              <h2>Top products</h2>
              {d.topProducts.map((x) => (
                <p key={x.productId}>
                  {x.name} · {x.units} units · {money(x.itemValue)}
                </p>
              ))}
              {!d.topProducts.length && <p>No paid sales in this period.</p>}
              <h2>Top sellers</h2>
              {(d.topSellers || []).map((x) => (
                <p key={x.sellerId}>
                  <Link to={"/admin/sellers/" + x.sellerId}>{x.name}</Link> ·{" "}
                  {money(x.allocatedValue)} allocated
                </p>
              ))}
              <h2>Top categories</h2>
              {d.topCategories.map((x) => (
                <p key={x.categoryId}>
                  {x.name} · {x.units} units · {money(x.itemValue)}
                </p>
              ))}
            </div>
            <div className="buyer-panel">
              <h2>Low stock</h2>
              {d.current.lowStockItems.map((x) => (
                <p key={x.skuId}>
                  <Link to={"/admin/products/" + x.productId}>{x.name}</Link> ·{" "}
                  {x.skuCode} · {x.stock} remaining
                </p>
              ))}
              {!d.current.lowStockItems.length && <p>No low-stock items.</p>}
            </div>
          </>
        )}
      </Read>
    </>
  );
}
function ImagePreview({ path, alt }) {
  const { authenticated } = useAuth(),
    fn = useRef(authenticated);
  fn.current = authenticated;
  const [url, set] = useState(""),
    [error, fail] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    let object;
    set("");
    fail(false);
    fn.current(path, { responseType: "image", signal: c.signal })
      .then((blob) => {
        if (!c.signal.aborted) {
          object = URL.createObjectURL(blob);
          set(object);
        }
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => {
      c.abort();
      if (object) URL.revokeObjectURL(object);
    };
  }, [path]);
  return url ? (
    <img src={url} alt={alt || "Product image"} className="seller-image" />
  ) : (
    <div className="seller-image-placeholder">
      {error ? "Image unavailable" : "Loading image…"}
    </div>
  );
}
function Notifications() {
  const [offset, setOffset] = useState(0),
    [unread, setUnread] = useState(false),
    s = useRead(pagePath("/notifications", offset, { unread: String(unread) })),
    a = useAction();
  return (
    <>
      <h1>Notifications</h1>
      <label className="check">
        <input
          type="checkbox"
          checked={unread}
          onChange={(e) => {
            setUnread(e.target.checked);
            setOffset(0);
          }}
        />{" "}
        Unread only
      </label>
      <Feedback a={a} />
      <Read s={s}>
        {(d) => (
          <>
            <div className="shopping-actions">
              <strong>{d.unreadCount} unread</strong>
              <button
                className="secondary"
                disabled={a.busy || !d.unreadCount}
                onClick={() =>
                  a.run("/notifications/read-all", {}, () => {
                    setOffset(0);
                    s.reload();
                  })
                }
              >
                Mark all as read
              </button>
              <button className="secondary" onClick={s.reload}>
                Refresh
              </button>
            </div>
            {d.items.map((n) => (
              <article
                key={n.id}
                className={"buyer-panel " + (!n.read_at ? "buyer-unread" : "")}
              >
                <h3>{n.title}</h3>
                <p>{n.body}</p>
                <small>{date(n.created_at)}</small>
                {!n.read_at && (
                  <p>
                    <button
                      className="secondary"
                      disabled={a.busy}
                      onClick={() =>
                        a.run(
                          "/notifications/" + enc(n.id) + "/read",
                          {},
                          s.reload,
                        )
                      }
                    >
                      Mark as read
                    </button>
                  </p>
                )}
              </article>
            ))}
            {!d.items.length && <p>No notifications on this page.</p>}
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </>
  );
}
function StatusFilter({ status, setStatus, setOffset, options }) {
  return (
    <label className="buyer-form">
      Status
      <select
        value={status}
        onChange={(e) => {
          setStatus(e.target.value);
          setOffset(0);
        }}
      >
        <option value="">All statuses</option>
        {options.map((v) => (
          <option key={v} value={v}>
            {label(v)}
          </option>
        ))}
      </select>
    </label>
  );
}
function RecordList({ kind, title, states, headers, render }) {
  const [offset, setOffset] = useState(0),
    [status, setStatus] = useState(""),
    s = useRead(pagePath("/admin/" + kind, offset, status ? { status } : {}));
  return (
    <>
      <h1>{title}</h1>
      <div className="management-toolbar">
        <StatusFilter
          status={status}
          setStatus={setStatus}
          setOffset={setOffset}
          options={states}
        />
      </div>
      <Read s={s}>
        {(d) => (
          <>
            <ManagementTable headers={headers} empty={!d.items.length}>
              {d.items.map(render)}
            </ManagementTable>
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </>
  );
}
function Moderate({ kind, record, path, reload }) {
  const a = useAction(),
    actions =
      kind === "seller"
        ? sellerActions(record.status)
        : productActions(record.status);
  return (
    <div className="buyer-panel">
      <h2>Moderation</h2>
      <Feedback a={a} />
      {actions.length ? (
        <form
          className="buyer-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = values(e);
            if (window.confirm("Apply " + f.action + " to this " + kind + "?"))
              a.run(
                path + "/status",
                () =>
                  moderationPayload(kind, record.status, f.action, f.reason),
                reload,
              );
          }}
        >
          <label>
            Action
            <select name="action" required>
              {actions.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Reason (required for rejection, suspension or removal)
            <textarea name="reason" maxLength={1000} />
          </label>
          <button disabled={a.busy}>Apply decision</button>
        </form>
      ) : (
        <p>No moderation action available.</p>
      )}
    </div>
  );
}
function Sellers() {
  return (
    <RecordList
      kind="sellers"
      title="Seller management"
      states={["pending", "approved", "rejected", "suspended"]}
      headers={["Business", "District", "Status", "Action"]}
      render={(r) => (
        <tr key={r.id}>
          <td>
            <strong>{r.business_name}</strong>
            <small>{r.contact_email}</small>
          </td>
          <td>{r.district}</td>
          <td>
            <StatusBadge value={r.status} />
          </td>
          <td>
            <Link to={"/admin/sellers/" + r.id}>Review seller</Link>
          </td>
        </tr>
      )}
    />
  );
}
function SellerDetail() {
  const { id } = useParams(),
    path = "/admin/sellers/" + enc(id),
    s = useRead(path);
  return (
    <>
      <Link to="/admin/sellers">← Sellers</Link>
      <Read s={s}>
        {({ seller: r }) => (
          <>
            <h1>{r.business_name}</h1>
            <article className="management-detail">
              <StatusBadge value={r.status} />
              <p>{r.description || "No description"}</p>
              <dl>
                <dt>District</dt>
                <dd>{r.district}</dd>
                <dt>Contact</dt>
                <dd>
                  {r.contact_email || "—"} · {r.contact_phone || "—"}
                </dd>
                <dt>Location</dt>
                <dd>{r.location_details || "—"}</dd>
                <dt>Submitted</dt>
                <dd>{date(r.created_at)}</dd>
                <dt>Last review</dt>
                <dd>{r.review_note || "—"}</dd>
              </dl>
            </article>
            <Moderate kind="seller" record={r} path={path} reload={s.reload} />
          </>
        )}
      </Read>
    </>
  );
}
function CategoryRow({ c, reload }) {
  const a = useAction();
  return (
    <form
      className="buyer-panel buyer-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = values(e);
        if (
          window.confirm(
            "Save category changes? Disabling a category can hide listings.",
          )
        )
          a.run(
            "/admin/categories/" + enc(c.id),
            () => categoryEdit(f.name, f.active === "true"),
            reload,
            "PATCH",
          );
      }}
    >
      <Field
        name="name"
        title="Category name"
        initial={c.name}
        maxLength={100}
      />
      <p className="muted">Slug: {c.slug}</p>
      <label>
        Status
        <select name="active" defaultValue={String(c.active)}>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </select>
      </label>
      <Feedback a={a} />
      <button className="secondary" disabled={a.busy}>
        Save category
      </button>
    </form>
  );
}
function BuyerAccess() {
  const lookup = useAction(),
    update = useAction();
  const [buyer, setBuyer] = useState(null),
    [result, setResult] = useState("");
  const busy = lookup.busy || update.busy;
  function search(event) {
    event.preventDefault();
    setBuyer(null);
    update.clearError();
    setResult("");
    const email = values(event).email.trim();
    lookup.run("/admin/buyers/lookup", { email }, (data) => {
      setBuyer(data.buyer);
      if (!data.buyer)
        setResult("No individual buyer account matched this email.");
    });
  }
  function apply(event) {
    event.preventDefault();
    const reason = values(event).reason.trim();
    const action = buyer.status === "active" ? "suspend" : "reactivate";
    if (reason.length < 5) {
      setResult("Enter a reason of at least five characters.");
      return;
    }
    if (
      !window.confirm(
        (action === "suspend" ? "Suspend access for " : "Restore access for ") +
          buyer.email +
          "?",
      )
    )
      return;
    setResult("");
    update.run(
      "/admin/buyers/" + enc(buyer.id) + "/access",
      { action, reason, version: buyer.version },
      (data) => {
        setBuyer(null);
        setResult(
          data.status === "suspended"
            ? "Access suspended. All sessions have ended."
            : "Access restored. The buyer can sign in again.",
        );
      },
    );
  }
  return (
    <>
      <h1>Buyer accounts</h1>
      <section className="buyer-panel">
        <h2>Find a buyer</h2>
        <p className="muted">
          Enter the exact email address. Seller profiles and administrator
          accounts are managed separately.
        </p>
        <form
          className="buyer-form buyer-lookup"
          onSubmit={search}
          onChange={() => {
            setBuyer(null);
            setResult("");
          }}
        >
          <Field
            title="Buyer email"
            name="email"
            type="email"
            autoComplete="off"
            maxLength={254}
            disabled={busy}
          />
          <button className="primary" disabled={busy}>
            {lookup.busy ? "Looking up…" : "Find buyer"}
          </button>
        </form>
        {lookup.error && (
          <p className="error" role="alert">
            {lookup.error}
          </p>
        )}
        {result && (
          <p className="notice" role="status">
            {result}
          </p>
        )}
      </section>
      {buyer && (
        <section className="buyer-panel">
          <div className="ai-head">
            <h2>{buyer.name}</h2>
            <span
              className={
                buyer.status === "active" ? "ai-state is-ready" : "ai-state"
              }
            >
              {label(buyer.status)}
            </span>
          </div>
          <p>{buyer.email}</p>
          {["active", "suspended"].includes(buyer.status) ? (
            <>
              <p className="muted">
                {buyer.status === "active"
                  ? "Suspension signs this buyer out and blocks new sign-ins. Existing orders remain in place."
                  : "Restoring access requires the buyer to sign in again. Old sessions stay closed."}
              </p>
              <form className="buyer-form access-decision" onSubmit={apply}>
                <label>
                  Reason for this decision
                  <textarea
                    name="reason"
                    required
                    rows={3}
                    minLength={5}
                    maxLength={500}
                    disabled={busy}
                  />
                </label>
                <p className="small muted">
                  The reason is saved in the audit log. Leave out private
                  details.
                </p>
                <button className="primary" disabled={busy}>
                  {update.busy
                    ? "Saving…"
                    : buyer.status === "active"
                      ? "Suspend access"
                      : "Restore access"}
                </button>
              </form>
              {update.error && (
                <p className="error" role="alert">
                  {update.error}
                </p>
              )}
            </>
          ) : (
            <p className="muted">
              Access changes are unavailable for this account.
            </p>
          )}
        </section>
      )}
    </>
  );
}
function SandboxReview({ category, reload }) {
  const a = useAction();
  return (
    <section className="buyer-panel sandbox-review">
      <span className="omni-kicker">Catalogue review</span>
      <h2>Sandbox listing detected</h2>
      <p>
        <strong>{category.name}</strong> has one associated product. Hiding the
        category removes both from shopping and recommendations. You can restore
        it by setting the category to Active.
      </p>
      <button
        className="secondary"
        disabled={a.busy}
        onClick={() => {
          if (
            window.confirm(
              "Hide " +
                category.name +
                " and its test listing? Order history will be preserved.",
            )
          ) {
            a.run(
              "/admin/categories/" + enc(category.id) + "/hide-sandbox",
              { slug: category.slug },
              reload,
            );
          }
        }}
      >
        {a.busy ? "Checking category…" : "Hide sandbox listing"}
      </button>
      <Feedback a={a} />
    </section>
  );
}
function Categories() {
  const s = useRead("/admin/category-supervision"),
    [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [selected, setSelected] = useState(null),
    [reason, setReason] = useState("");
  const a = useAction();
  return (
    <>
      <h1>Categories</h1>
      <p className="muted">
        Manage seller-created categories. Deactivate categories that are still
        in use.
      </p>
      <div className="management-toolbar">
        <label className="management-search">
          Search categories
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Name, slug or seller"
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
      </div>
      <Feedback a={a} />
      <Read s={s}>
        {(d) => {
          const rows = d.items.filter(
            (c) =>
              (!status || String(c.active) === status) &&
              [c.name, c.creator_name, c.slug].some((v) =>
                String(v || "")
                  .toLowerCase()
                  .includes(q.trim().toLowerCase()),
              ),
          );
          return (
            <>
              {d.items.filter(sandboxCategory).map((c) => (
                <SandboxReview key={c.id} category={c} reload={s.reload} />
              ))}
              <ManagementTable
                headers={[
                  "Category",
                  "Created by",
                  "Products",
                  "Status",
                  "Actions",
                ]}
                empty={!rows.length}
              >
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.name}</strong>
                      <small>{c.slug}</small>
                    </td>
                    <td>{c.creator_name || "Legacy category"}</td>
                    <td>{c.product_count}</td>
                    <td>
                      <StatusBadge value={c.active ? "active" : "inactive"} />
                    </td>
                    <td>
                      <div className="management-actions">
                        <button
                          className="secondary"
                          onClick={() => {
                            setSelected({ c, action: "edit" });
                            setReason("");
                          }}
                        >
                          Edit
                        </button>
                        <button
                          className="management-danger"
                          disabled={Number(c.product_count) > 0 || a.busy}
                          onClick={() => {
                            setSelected({ c, action: "delete" });
                            setReason("");
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </ManagementTable>
            </>
          );
        }}
      </Read>
      {selected?.action === "edit" && (
        <section className="management-decision">
          <h2>Edit {selected.c.name}</h2>
          <CategoryRow
            key={selected.c.id}
            c={selected.c}
            reload={() => {
              setSelected(null);
              s.reload();
            }}
          />
          <button className="secondary" onClick={() => setSelected(null)}>
            Close editor
          </button>
        </section>
      )}
      {selected?.action === "delete" && (
        <form
          className="buyer-form management-decision"
          onSubmit={(e) => {
            e.preventDefault();
            if (window.confirm("Permanently delete this unused category?"))
              a.run(
                "/admin/buyers/category/" + enc(selected.c.id) + "/delete",
                { slug: selected.c.slug, reason },
                () => {
                  setSelected(null);
                  s.reload();
                },
              );
          }}
        >
          <h2>Delete {selected.c.name}</h2>
          <p>
            Only unused categories without dependent records can be removed.
          </p>
          <label>
            Reason
            <textarea
              required
              minLength={5}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="management-actions">
            <button className="management-danger" disabled={a.busy}>
              Confirm deletion
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setSelected(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </>
  );
}
function Products() {
  return (
    <RecordList
      kind="products"
      title="Product moderation"
      states={["draft", "pending", "published", "rejected", "archived"]}
      headers={["Product", "Status", "Action"]}
      render={(p) => (
        <tr key={p.id}>
          <td>
            <strong>{p.name}</strong>
            <small>{p.brand || ""}</small>
          </td>
          <td>
            <StatusBadge value={p.status} />
          </td>
          <td>
            <Link to={"/admin/products/" + p.id}>Review product</Link>
          </td>
        </tr>
      )}
    />
  );
}
function ProductDetail() {
  const { id } = useParams(),
    path = "/admin/products/" + enc(id),
    s = useRead(path);
  return (
    <>
      <Link to="/admin/products">← Products</Link>
      <Read s={s}>
        {({ product: p }) => (
          <>
            <h1>{p.name}</h1>
            <article className="management-detail">
              <StatusBadge value={p.status} />
              <p>{p.description || "No description"}</p>
              <p>Brand: {p.brand || "—"}</p>
              <p>
                Seller:{" "}
                <Link to={"/admin/sellers/" + p.seller_id}>View seller</Link>
              </p>
              <p>Previous moderation: {p.moderation_note || "—"}</p>
              <h2>Images</h2>
              <div className="seller-images">
                {(p.images || []).map((i) => (
                  <div key={i.id}>
                    <ImagePreview
                      path={path + "/images/" + enc(i.id)}
                      alt={i.alt_text || p.name}
                    />
                    <small>{i.alt_text || "No alternative text"}</small>
                  </div>
                ))}
              </div>
              {!p.images?.length && <p>No images.</p>}
              <h2>Variants</h2>
              {(p.skus || []).map((k) => (
                <div key={k.id}>
                  <strong>
                    {k.label} · {k.sku_code}
                  </strong>
                  <p>
                    {money(k.price)} · Sale{" "}
                    {k.sale_price ? money(k.sale_price) : "—"} · {k.stock} in
                    stock · {k.active ? "Active" : "Inactive"}
                  </p>
                  <p>
                    {Object.entries(k.options || {})
                      .map(([n, v]) => `${n}: ${v}`)
                      .join(", ")}
                  </p>
                </div>
              ))}
            </article>
            <Moderate kind="product" record={p} path={path} reload={s.reload} />
          </>
        )}
      </Read>
    </>
  );
}
function Orders() {
  const [offset, setOffset] = useState(0),
    s = useRead(pagePath("/admin/orders", offset));
  return (
    <>
      <h1>Seller orders</h1>
      <p className="muted">
        Orders are listed by seller group. Payment eligibility is verified
        separately in the configured environment.
      </p>
      <Read s={s}>
        {(d) => (
          <>
            <ManagementTable
              headers={["Order", "Placed", "Status", "Total", "Action"]}
              empty={!d.items.length}
            >
              {d.items.map((g) => (
                <tr key={g.id}>
                  <td>
                    <strong>Order {g.reference}</strong>
                  </td>
                  <td>{date(g.placed_at)}</td>
                  <td>
                    <StatusBadge value={g.status} />
                  </td>
                  <td>{money(g.total)}</td>
                  <td>
                    <Link to={"/admin/orders/" + g.id}>View group</Link>
                  </td>
                </tr>
              ))}
            </ManagementTable>
            <Pager
              offset={offset}
              setOffset={setOffset}
              more={d.items.length === 20}
            />
          </>
        )}
      </Read>
    </>
  );
}
function Payment({ orderId, refresh }) {
  const path = "/admin/orders/" + enc(orderId) + "/payment",
    s = useRead(path),
    a = useAction();
  return (
    <article className="buyer-panel">
      <h2>Parent order payment</h2>
      <Feedback a={a} />
      <Read s={s}>
        {({ payment: p }) => (
          <>
            <p>
              {money(p.amount)} · {label(p.status)} ·{" "}
              {p.mode === "test" ? "Sandbox" : p.mode}
            </p>
            <p className="muted">
              This amount covers the parent order, not just this seller group.
            </p>
            <button
              className="secondary"
              disabled={a.busy || p.status === "paid"}
              onClick={() =>
                a.run(path + "/verify", {}, () => {
                  s.reload();
                  refresh();
                })
              }
            >
              Verify with PayChangu
            </button>
          </>
        )}
      </Read>
      <button className="secondary" onClick={s.reload}>
        Refresh payment
      </button>
    </article>
  );
}
function OrderDetail() {
  const { id } = useParams(),
    path = "/admin/order-groups/" + enc(id) + "/fulfilment",
    s = useRead(path),
    a = useAction();
  return (
    <>
      <Link to="/admin/orders">← Orders</Link>
      <h1>Order fulfilment oversight</h1>
      <Read s={s}>
        {({ group: g }) => {
          const next = adminNext(g);
          return (
            <>
              <article className="buyer-panel">
                <p className="seller-state">{label(g.status)}</p>
                <p>
                  {label(g.fulfillment_method)} ·{" "}
                  {g.payment_eligible
                    ? "Verified eligible payment"
                    : "Payment not eligible"}
                </p>
                <p>Seller group total: {money(g.total)}</p>
                {g.items?.map((i) => (
                  <p key={i.id}>
                    {i.product_name} × {i.quantity} — {money(i.line_total)}
                  </p>
                ))}
                {g.shipment && (
                  <p>
                    Carrier: {g.shipment.carrier} · Tracking:{" "}
                    {g.shipment.tracking_reference || "—"}
                  </p>
                )}
                <h3>Status history</h3>
                {g.history?.map((h, i) => (
                  <p key={i}>
                    {label(h.to_status)} · {date(h.changed_at)} ·{" "}
                    {h.reason || "—"}
                  </p>
                ))}
              </article>
              <Payment orderId={g.order_id} refresh={s.reload} />
              <article className="buyer-panel">
                <h2>Administrative transition</h2>
                <p>
                  Use only for justified intervention. Delivery must reflect
                  actual receipt; use fictional shipment data only for sandbox
                  tests.
                </p>
                <Feedback a={a} />
                {next ? (
                  <form
                    className="buyer-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = values(e);
                      if (window.confirm("Move order to " + next + "?"))
                        a.run(
                          path,
                          () =>
                            adminFulfilment(g, f.reason, f.carrier, f.tracking),
                          s.reload,
                        );
                    }}
                  >
                    <p>
                      Next status: <strong>{label(next)}</strong>
                    </p>
                    {next === "dispatched" && (
                      <>
                        <Field name="carrier" title="Carrier" maxLength={120} />
                        <Field
                          name="tracking"
                          title="Tracking reference"
                          maxLength={120}
                          required={false}
                        />
                      </>
                    )}
                    <label>
                      Audit reason
                      <textarea name="reason" required maxLength={500} />
                    </label>
                    <button disabled={a.busy}>Apply transition</button>
                  </form>
                ) : (
                  <p>No eligible transition.</p>
                )}
              </article>
            </>
          );
        }}
      </Read>
    </>
  );
}
function ReviewRow({ r, reload }) {
  const a = useAction(),
    actions = reviewActions(r.status);
  return (
    <article className="buyer-panel">
      <h3>
        {r.product_name} · {r.rating}/5
      </h3>
      <p>{r.body || "No written review"}</p>
      <p>
        {label(r.status)} · {date(r.created_at)}
      </p>
      <Feedback a={a} />
      {actions.length > 0 && (
        <form
          className="buyer-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = values(e);
            if (window.confirm("Apply review moderation?"))
              a.run(
                "/admin/reviews/" + enc(r.id) + "/status",
                () => reviewModeration(r.status, f.status, f.reason),
                reload,
              );
          }}
        >
          <label>
            New status
            <select name="status">
              {actions.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Reason
            <textarea name="reason" maxLength={500} required />
          </label>
          <button disabled={a.busy}>Apply decision</button>
        </form>
      )}
    </article>
  );
}
function Reviews() {
  const [offset, setOffset] = useState(0),
    [status, setStatus] = useState(""),
    s = useRead(pagePath("/admin/reviews", offset, status ? { status } : {}));
  return (
    <>
      <h1>Review moderation</h1>
      <StatusFilter
        status={status}
        setStatus={setStatus}
        setOffset={setOffset}
        options={["pending", "published", "hidden"]}
      />
      <Read s={s}>
        {(d) => (
          <>
            {!d.items.length && <p>No reviews.</p>}
            {d.items.map((r) => (
              <ReviewRow key={r.id + ":" + r.status} r={r} reload={s.reload} />
            ))}
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </>
  );
}
function Support() {
  const [offset, setOffset] = useState(0),
    [status, setStatus] = useState(""),
    s = useRead(pagePath("/support/cases", offset, status ? { status } : {}));
  return (
    <>
      <h1>Support cases</h1>
      <StatusFilter
        status={status}
        setStatus={setStatus}
        setOffset={setOffset}
        options={["open", "reviewing", "resolved", "closed"]}
      />
      <Read s={s}>
        {(d) => (
          <>
            {!d.items.length && <p>No cases.</p>}
            {d.items.map((c) => (
              <article key={c.id} className="order-row">
                <div>
                  <strong>{c.subject}</strong>
                  <p>
                    {label(c.status)} · {label(c.priority)}
                  </p>
                </div>
                <Link className="secondary" to={"/admin/support/" + c.id}>
                  Open case
                </Link>
              </article>
            ))}
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </>
  );
}
function Case() {
  const { id } = useParams(),
    path = "/support/cases/" + enc(id),
    s = useRead(path),
    [offset, setOffset] = useState(0),
    m = useRead(pagePath(path + "/messages", offset)),
    a = useAction();
  return (
    <>
      <Link to="/admin/support">← Support cases</Link>
      <Read s={s}>
        {({ case: c }) => (
          <>
            <h1>{c.subject}</h1>
            <article className="buyer-panel">
              <p>{c.description}</p>
              <p>
                {label(c.status)} · {label(c.priority)}
              </p>
              {c.resolution && <p>Resolution: {c.resolution}</p>}
              {c.sellerOrderId && (
                <Link to={"/admin/orders/" + c.sellerOrderId}>
                  Related order group
                </Link>
              )}
              {c.productId && (
                <Link to={"/admin/products/" + c.productId}>
                  Related product
                </Link>
              )}
              {c.sellerId && (
                <Link to={"/admin/sellers/" + c.sellerId}>Related seller</Link>
              )}
            </article>
            <Feedback a={a} />
            {supportActions(c.status).length > 0 && (
              <form
                className="buyer-panel buyer-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = values(e);
                  if (window.confirm("Update support case?"))
                    a.run(
                      path + "/status",
                      () => supportUpdate(c, f.status, f.priority, f.reason),
                      s.reload,
                    );
                }}
              >
                <h2>Case management</h2>
                <label>
                  Status
                  <select name="status">
                    {supportActions(c.status).map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Priority
                  <select name="priority" defaultValue={c.priority}>
                    {["low", "normal", "high", "urgent"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Reason or resolution
                  <textarea name="reason" required maxLength={2000} />
                </label>
                <button disabled={a.busy}>Update case</button>
              </form>
            )}
            <h2>Conversation</h2>
            <Read s={m}>
              {(d) => (
                <>
                  {d.items.map((x) => (
                    <article key={x.id} className="buyer-panel">
                      <strong>
                        {label(x.authorRole)}
                        {x.mine ? " (you)" : ""}
                      </strong>
                      <p style={{ whiteSpace: "pre-wrap" }}>{x.body}</p>
                      <small>{date(x.createdAt)}</small>
                    </article>
                  ))}
                  <Pager
                    offset={offset}
                    setOffset={setOffset}
                    more={d.hasMore}
                  />
                </>
              )}
            </Read>
            {["open", "reviewing"].includes(c.status) && (
              <form
                className="buyer-panel buyer-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    f = values(e);
                  a.run(path + "/messages", { body: f.body.trim() }, () => {
                    form.reset();
                    m.reload();
                  });
                }}
              >
                <label>
                  Reply
                  <textarea name="body" required maxLength={4000} />
                </label>
                <button disabled={a.busy}>Send reply</button>
              </form>
            )}
          </>
        )}
      </Read>
    </>
  );
}
function RecommendationMetrics() {
  const s = useRead("/admin/recommendation-metrics");
  const readiness = useRead("/admin/recommendation-readiness");
  const { user } = useAuth();
  return (
    <>
      <div className="ai-head">
        <h1>Recommendation performance</h1>
        <button
          className="secondary"
          disabled={s.loading || readiness.loading}
          onClick={() => {
            s.reload();
            readiness.reload();
          }}
        >
          Refresh data
        </button>
      </div>
      <Read s={readiness}>{(data) => <Readiness data={data} />}</Read>
      <AIEvaluation key={user.id} />
      <Read s={s}>
        {(d) => (
          <div className="buyer-panel">
            <span className="omni-kicker">
              {d.mode === "live" ? "Live" : "Test"} · Last 30 days
            </span>
            <h2>Recommendation engagement</h2>
            <p className="muted">
              Only consenting buyers are counted. A matched click follows a
              recorded impression for the same item and run. Click rate measures
              engagement. Use the offline report to assess ranking quality.
            </p>
            {!d.items.length ? (
              <p>No recommendation feedback yet.</p>
            ) : (
              <div
                className="table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Engagement figures"
              >
                <table>
                  <thead>
                    <tr>
                      <th>Method</th>
                      <th>Runs</th>
                      <th>Ranked items</th>
                      <th>Impressions</th>
                      <th>Clicks</th>
                      <th>Matched click rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((x) => (
                      <tr key={x.algorithm}>
                        <td>{x.algorithm}</td>
                        <td>{x.runs}</td>
                        <td>{x.recommended_items}</td>
                        <td>{x.impressions}</td>
                        <td>{x.clicks}</td>
                        <td>
                          {x.impressions
                            ? `${((100 * x.matched_clicks) / x.impressions).toFixed(1)}%`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Read>
    </>
  );
}
function Workspace() {
  const links = [
    ["/admin", "Overview"],
    ["/admin/buyers", "Users"],
    ["/admin/sellers", "Sellers"],
    ["/admin/categories", "Categories"],
    ["/admin/products", "Product moderation"],
    ["/admin/orders", "Orders & payments"],
    ["/admin/reviews", "Reviews"],
    ["/admin/reports", "Reports"],
    ["/admin/recommendations", "AI performance"],
    ["/admin/notifications", "Notifications"],
    ["/admin/support", "Support cases"],
    ["/admin/security", "Account security"],
  ];
  return (
    <section className="section buyer-workspace seller-workspace omni-workspace admin-workspace">
      <WorkspaceNavigation
        className="buyer-sidebar"
        aria-label="Admin workspace navigation"
      >
        <strong>Administrator workspace</strong>
        {links.map(([to, n]) => (
          <NavLink key={to} to={to} end={to === "/admin"}>
            {n}
          </NavLink>
        ))}
      </WorkspaceNavigation>
      <div className="buyer-content">
        <Routes>
          <Route index element={<Report overview />} />
          <Route path="buyers" element={<ManagementDirectory />} />
          <Route path="sellers" element={<Sellers />} />
          <Route path="sellers/:id" element={<SellerDetail />} />
          <Route path="categories" element={<Categories />} />
          <Route path="products" element={<Products />} />
          <Route path="products/:id" element={<ProductDetail />} />
          <Route path="orders" element={<Orders />} />
          <Route path="orders/:id" element={<OrderDetail />} />
          <Route path="reviews" element={<Reviews />} />
          <Route path="reports" element={<Report />} />
          <Route path="recommendations" element={<RecommendationMetrics />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="support" element={<Support />} />
          <Route path="support/:id" element={<Case />} />
          <Route path="security" element={<AccountSecurity />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </div>
    </section>
  );
}
export function AdminPortal() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!user.roles.includes("admin"))
    return <Navigate to={roleHome(user.roles)} replace />;
  return <Workspace key={user.id} />;
}
