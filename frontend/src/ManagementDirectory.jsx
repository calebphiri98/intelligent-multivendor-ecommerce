import React, { useEffect, useState, useRef } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { StatusBadge } from "./ManagementTable.jsx";
export function ManagementDirectory() {
  const { authenticated, user } = useAuth(),
    ref = useRef(authenticated);
  ref.current = authenticated;
  const [role, setRole] = useState(""),
    [status, setStatus] = useState(""),
    [draft, setDraft] = useState(""),
    [q, setQ] = useState(""),
    [offset, setOffset] = useState(0),
    [revision, reload] = useState(0);
  const [state, setState] = useState({ loading: true }),
    [selected, setSelected] = useState(null),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    ref
      .current("/admin/buyers/directory", {
        method: "POST",
        body: { role, status, q, offset, limit: 20 },
        signal: controller.signal,
      })
      .then((data) => {
        if (!controller.signal.aborted) setState({ data });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setState({ error: e.message });
      });
    return () => controller.abort();
  }, [role, status, q, offset, revision, user?.id]);
  function choose(row, action) {
    setSelected({ row, action });
    setReason("");
    setError("");
    setMessage("");
  }
  async function decide(e) {
    e.preventDefault();
    if (lock.current || !selected) return;
    const { row, action } = selected;
    if (
      !window.confirm(
        action === "delete"
          ? "Permanently remove access and personal profile data? Order and audit records may have to be retained."
          : action + " this account?",
      )
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const d = await authenticated(
        "/admin/buyers/" + encodeURIComponent(row.id) + "/decision",
        {
          method: "POST",
          body: { action, reason: reason.trim(), version: row.version },
        },
      );
      setSelected(null);
      setMessage(
        d.outcome === "anonymized"
          ? "Account removed from access; historical records retained."
          : d.outcome === "deleted"
            ? "Account permanently deleted."
            : d.outcome === "suspended"
              ? "Account suspended; sessions revoked."
              : "Account access restored.",
      );
      setOffset(0);
      reload((n) => n + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const filter = (setter, value) => {
    setter(value);
    setOffset(0);
    setSelected(null);
  };
  return (
    <>
      <header className="management-heading">
        <div>
          <h1>User management</h1>
          <p>
            Browse buyer, seller and administrator accounts. Manage access
            without losing order history.
          </p>
        </div>
      </header>
      <form
        className="management-toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          filter(setQ, draft.trim());
        }}
      >
        <label className="management-search">
          Search users
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={254}
            placeholder="Name, email or business"
          />
        </label>
        <button className="primary">Search</button>
        <label>
          Role
          <select
            value={role}
            onChange={(e) => filter(setRole, e.target.value)}
          >
            <option value="">All roles</option>
            <option value="buyer">Buyer</option>
            <option value="seller">Seller</option>
            <option value="admin">Administrator</option>
          </select>
        </label>
        <label>
          Account status
          <select
            value={status}
            onChange={(e) => filter(setStatus, e.target.value)}
          >
            <option value="">All statuses</option>
            {["active", "suspended", "deactivated"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setDraft("");
            setQ("");
            setRole("");
            setStatus("");
            setOffset(0);
            setSelected(null);
          }}
        >
          Clear filters
        </button>
      </form>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {state.loading ? (
        <p role="status">Loading users…</p>
      ) : state.error ? (
        <div role="alert">
          {state.error}{" "}
          <button onClick={() => reload((n) => n + 1)}>Retry</button>
        </div>
      ) : (
        <>
          <div className="management-table-scroll">
            <table className="management-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {state.data.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                      <small>{r.email}</small>
                      {r.business_name && <small>{r.business_name}</small>}
                    </td>
                    <td>
                      {r.roles.join(", ")}
                      {r.seller_status && (
                        <small>Seller: {r.seller_status}</small>
                      )}
                    </td>
                    <td>
                      <StatusBadge value={r.status} />
                    </td>
                    <td>
                      <div className="management-actions">
                        {r.seller_id && (
                          <Link to={"/admin/sellers/" + r.seller_id}>
                            Seller details
                          </Link>
                        )}
                        {r.id !== user?.id &&
                          r.roles.length === 1 &&
                          !r.roles.includes("admin") &&
                          r.status !== "deactivated" && (
                            <>
                              <button
                                className="secondary"
                                disabled={busy}
                                onClick={() =>
                                  choose(
                                    r,
                                    r.status === "active"
                                      ? "suspend"
                                      : "reactivate",
                                  )
                                }
                              >
                                {r.status === "active" ? "Suspend" : "Restore"}
                              </button>
                              <button
                                className="management-danger"
                                disabled={busy}
                                onClick={() => choose(r, "delete")}
                              >
                                Delete
                              </button>
                            </>
                          )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!state.data.items.length && (
              <p className="management-empty">No matching users.</p>
            )}
          </div>
          <div className="pagination">
            <button
              disabled={!offset || busy}
              className="secondary"
              onClick={() => {
                setSelected(null);
                setOffset(offset - 20);
              }}
            >
              Previous
            </button>
            <span>Page {offset / 20 + 1}</span>
            <button
              disabled={!state.data.hasMore || busy}
              className="secondary"
              onClick={() => {
                setSelected(null);
                setOffset(offset + 20);
              }}
            >
              Next
            </button>
          </div>
        </>
      )}
      {selected && (
        <form className="management-decision buyer-form" onSubmit={decide}>
          <h2>
            {selected.action === "delete"
              ? "Delete account"
              : selected.action === "suspend"
                ? "Suspend access"
                : "Restore access"}{" "}
            — {selected.row.name}
          </h2>
          {selected.action === "delete" && (
            <p>
              Unresolved orders, payments, refunds or support cases block
              deletion. Historical records are retained when required.
            </p>
          )}
          <label>
            Decision reason
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={5}
              maxLength={500}
              rows={2}
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="management-actions">
            <button
              disabled={busy}
              className={
                selected.action === "delete" ? "management-danger" : "primary"
              }
            >
              Confirm {selected.action}
            </button>
            <button
              type="button"
              disabled={busy}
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
