import { WorkspaceNavigation } from "./WorkspaceNavigation.jsx";
import React, { useEffect, useRef, useState } from "react";
import {
  Link,
  NavLink,
  useParams,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { money } from "./api.js";
import {
  receiptPayload,
  reviewPayload,
  supportPayload,
  canCancel,
  pagePath,
} from "./account.js";
const date = (v) =>
  v
    ? new Date(v).toLocaleString("en-MW", { timeZone: "Africa/Blantyre" })
    : "—";
const label = (v) => String(v || "Unknown").replaceAll("_", " ");
function useRead(path) {
  const { authenticated, user } = useAuth(),
    fn = useRef(authenticated);
  fn.current = authenticated;
  const [version, bump] = useState(0),
    [s, set] = useState({ loading: true });
  useEffect(() => {
    let active = true;
    const c = new AbortController();
    set({ loading: true });
    fn.current(path, { signal: c.signal })
      .then((data) => active && set({ data }))
      .catch((e) => active && set({ error: e.message }));
    return () => {
      active = false;
      c.abort();
    };
  }, [path, version, user?.id]);
  return { ...s, reload: () => bump((v) => v + 1) };
}
function Read({ state, children }) {
  return state.loading ? (
    <p role="status" className="status">
      Loading…
    </p>
  ) : state.error ? (
    <div className="status" role="alert">
      <p>{state.error}</p>
      <button className="secondary" onClick={state.reload}>
        Try again
      </button>
    </div>
  ) : (
    children(state.data)
  );
}
function useWrite() {
  const { authenticated } = useAuth(),
    lock = useRef(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function run(path, body, after, method = "POST") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await authenticated(path, { method, body });
      setNotice("Saved successfully.");
      after?.(data);
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, notice, run };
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
const links = [
  ["/account", "Overview"],
  ["/account/orders", "My orders"],
  ["/wishlist", "Wishlist"],
  ["/account/reviews", "My reviews"],
  ["/account/notifications", "Notifications"],
  ["/account/support", "Support centre"],
  ["/account/addresses", "Saved addresses"],
  ["/account/privacy", "Privacy settings"],
  ["/account/security", "Account security"],
];
export function AccountLayout({ title, children }) {
  return (
    <section className="section buyer-workspace omni-workspace customer-workspace">
      <WorkspaceNavigation
        className="buyer-sidebar"
        aria-label="Buyer account navigation"
      >
        <strong>My account</strong>
        {links.map(([to, text]) => (
          <NavLink key={to} to={to} end={to === "/account"}>
            {text}
          </NavLink>
        ))}
      </WorkspaceNavigation>
      <div className="buyer-content">
        {title && <h1>{title}</h1>}
        {children}
      </div>
    </section>
  );
}
function Pager({ offset, setOffset, more, busy }) {
  return (
    <div className="pagination">
      <button
        className="secondary"
        disabled={!offset || busy}
        onClick={() => setOffset((v) => Math.max(0, v - 20))}
      >
        Previous
      </button>
      <span>Page {offset / 20 + 1}</span>
      <button
        className="secondary"
        disabled={!more || busy || offset >= 10000}
        onClick={() => setOffset((v) => v + 20)}
      >
        Next
      </button>
    </div>
  );
}
export function AccountOverview() {
  const { user } = useAuth(),
    orders = useRead("/buyer/orders?limit=5&offset=0"),
    notifications = useRead("/notifications?limit=1&offset=0");
  return (
    <AccountLayout title={"Welcome, " + user.full_name}>
      <div className="buyer-panel">
        <h2>Account details</h2>
        <p>{user.email}</p>
        <p>Account status: {label(user.status)}</p>
      </div>
      <div className="buyer-tiles">
        <Link to="/account/orders">My orders</Link>
        <Link to="/wishlist">Saved products</Link>
        <div>
          <Link to="/account/notifications">Notifications</Link>
          <Read state={notifications}>
            {(d) => <strong>{d.unreadCount} unread</strong>}
          </Read>
        </div>
        <Link to="/account/support">Get support</Link>
      </div>
      <h2>Recent orders</h2>
      <Read state={orders}>
        {(d) => (
          <>
            {d.items.length === 0 && <p>No orders yet.</p>}
            {d.items.map((o) => (
              <article className="order-row" key={o.id}>
                <div>
                  <strong>Order {o.reference}</strong>
                  <p className="muted small">{date(o.placed_at)}</p>
                </div>
                <strong>{money(o.active_total)}</strong>
                <Link to={"/account/orders/" + o.id}>View order</Link>
              </article>
            ))}
          </>
        )}
      </Read>
    </AccountLayout>
  );
}
export function GroupTracking({ group, order, onChange }) {
  const path = "/buyer/order-groups/" + encodeURIComponent(group.id),
    s = useRead(path + "/fulfilment"),
    a = useWrite();
  return (
    <div className="buyer-tracking">
      <Read state={s}>
        {(d) => {
          const g = d.group,
            receipt = receiptPayload(g),
            steps =
              g.fulfillment_method === "collection"
                ? ["pending", "confirmed", "processing", "ready", "delivered"]
                : [
                    "pending",
                    "confirmed",
                    "processing",
                    "ready",
                    "dispatched",
                    "delivered",
                  ];
          const index = steps.indexOf(g.status);
          const recorded = new Set((g.history || []).map((h) => h.to_status));
          return (
            <>
              <h3>Order tracking · {label(g.fulfillment_method)}</h3>
              {g.status === "cancelled" ? (
                <p className="notice">Cancelled</p>
              ) : (
                <ol className="buyer-timeline">
                  {steps.map((step, i) => (
                    <li
                      key={step}
                      className={
                        i === index || recorded.has(step) ? "reached" : ""
                      }
                    >
                      {label(step)}{" "}
                      {i === index ? (
                        <strong> — Current</strong>
                      ) : i < index && !recorded.has(step) ? (
                        " — Not recorded"
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
              {g.shipment && (
                <div className="buyer-panel">
                  <strong>Shipment</strong>
                  <p>Carrier: {g.shipment.carrier || "—"}</p>
                  <p>Tracking: {g.shipment.tracking_reference || "—"}</p>
                  <p>Dispatched: {date(g.shipment.dispatched_at)}</p>
                  <p>Delivered: {date(g.shipment.delivered_at)}</p>
                </div>
              )}
              <details>
                <summary>Status history</summary>
                {g.history?.map((h, i) => (
                  <p key={i}>
                    {label(h.to_status)} · {date(h.changed_at)}
                  </p>
                ))}
              </details>
              <Feedback a={a} />
              <div className="shopping-actions">
                <button
                  className="secondary"
                  onClick={s.reload}
                  disabled={a.busy}
                >
                  Refresh tracking
                </button>
                {receipt && (
                  <button
                    className="primary"
                    disabled={a.busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Confirm that you actually received or collected these products?",
                        )
                      )
                        a.run(path + "/fulfilment", receipt, () => {
                          s.reload();
                          onChange?.();
                        });
                    }}
                  >
                    Confirm receipt
                  </button>
                )}
                <Link
                  to={"/account/support/new?group=" + encodeURIComponent(g.id)}
                >
                  Report an issue
                </Link>
              </div>
              {canCancel(g, order) && (
                <form
                  className="buyer-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const reason = new FormData(e.currentTarget)
                      .get("reason")
                      .trim();
                    if (
                      reason &&
                      window.confirm(
                        "Request cancellation of this seller order?",
                      )
                    )
                      a.run(path + "/cancel", { reason }, () => {
                        s.reload();
                        onChange?.();
                      });
                  }}
                >
                  <label>
                    Cancellation reason
                    <input name="reason" required maxLength={500} />
                  </label>
                  <button className="secondary" disabled={a.busy}>
                    Request cancellation
                  </button>
                  <small>
                    Only eligible unpaid orders can be cancelled. Pending
                    external payments may prevent cancellation.
                  </small>
                </form>
              )}
              {g.status === "delivered" && (
                <Link to="/account/reviews">Review purchased products</Link>
              )}
            </>
          );
        }}
      </Read>
    </div>
  );
}
function ReviewEditor({ item, reload }) {
  const [rating, setRating] = useState(item.review?.rating ?? 5),
    [body, setBody] = useState(item.review?.body ?? ""),
    a = useWrite();
  return (
    <article className="buyer-panel">
      <h3>{item.product_name}</h3>
      <p className="muted">
        Verified purchase ·{" "}
        {item.review ? label(item.review.status) : "Not reviewed"}
      </p>
      <form
        className="buyer-form"
        onSubmit={(e) => {
          e.preventDefault();
          a.run(
            "/buyer/order-items/" +
              encodeURIComponent(item.order_item_id) +
              "/review",
            reviewPayload(rating, body),
            reload,
            item.review ? "PUT" : "POST",
          );
        }}
      >
        <label>
          Rating
          <select value={rating} onChange={(e) => setRating(e.target.value)}>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} star{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Review (optional)
          <textarea
            rows={3}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <Feedback a={a} />
        <button className="primary" disabled={a.busy}>
          {item.review ? "Save edited review" : "Submit review"}
        </button>
        <small>New and edited reviews require moderation.</small>
      </form>
    </article>
  );
}
export function Reviews() {
  const [offset, setOffset] = useState(0),
    s = useRead(pagePath("/buyer/reviews", offset));
  return (
    <AccountLayout title="My reviews">
      <Read state={s}>
        {(d) => (
          <>
            {!d.items.length && (
              <p>No eligible delivered purchases on this page.</p>
            )}
            {d.items.map((i) => (
              <ReviewEditor
                key={i.order_item_id + ":" + (i.review?.updated_at || "new")}
                item={i}
                reload={s.reload}
              />
            ))}
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </AccountLayout>
  );
}
export function Notifications() {
  const [offset, setOffset] = useState(0),
    [unread, setUnread] = useState(false),
    s = useRead(pagePath("/notifications", offset, { unread: String(unread) })),
    a = useWrite();
  return (
    <AccountLayout title="Notifications">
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
      <Read state={s}>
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
            {!d.items.length && <p>No notifications on this page.</p>}
            {d.items.map((n) => (
              <article
                className={"buyer-panel " + (!n.read_at ? "buyer-unread" : "")}
                key={n.id}
              >
                <h3>{n.title}</h3>
                <p>{n.body}</p>
                <p className="muted small">{date(n.created_at)}</p>
                {!n.read_at && (
                  <button
                    className="secondary"
                    disabled={a.busy}
                    onClick={() =>
                      a.run(
                        "/notifications/" + encodeURIComponent(n.id) + "/read",
                        {},
                        s.reload,
                      )
                    }
                  >
                    Mark as read
                  </button>
                )}
              </article>
            ))}
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </AccountLayout>
  );
}
export function Privacy() {
  const s = useRead("/buyer/privacy"),
    a = useWrite();
  return (
    <AccountLayout title="Privacy settings">
      <Read state={s}>
        {(d) => (
          <div className="buyer-panel">
            <h2>Personalised recommendations</h2>
            <p>
              Choose whether to use your shopping activity for recommendations.
              Product views and category selections help us learn what you like.
              You can shop with this setting off.
            </p>
            <p>Recorded interactions: {d.interactionCount}</p>
            <label className="check">
              <input
                type="checkbox"
                checked={d.personalizationEnabled === true}
                disabled={a.busy}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  if (
                    !enabled &&
                    !window.confirm(
                      "Disable personalisation and delete optional interaction and recommendation history?",
                    )
                  )
                    return;
                  a.run(
                    "/buyer/privacy",
                    { personalizationEnabled: enabled },
                    s.reload,
                    "PUT",
                  );
                }}
              />{" "}
              Enable personalisation
            </label>
            <p className="muted">
              Turning this off clears your optional activity and recommendation
              history. Your orders and reviews stay available.
            </p>
            {d.personalizationEnabled === true && (
              <Link className="secondary" to="/shop">
                Browse products
              </Link>
            )}
            <Feedback a={a} />
          </div>
        )}
      </Read>
    </AccountLayout>
  );
}
export function Addresses() {
  const s = useRead("/buyer/addresses"),
    a = useWrite();
  return (
    <AccountLayout title="Saved addresses">
      <Read state={s}>
        {(d) => (
          <>
            {!d.items.length && <p>No saved addresses.</p>}
            {d.items.map((x) => (
              <article className="buyer-panel" key={x.id}>
                <strong>{x.recipient}</strong>
                <p>{x.phone}</p>
                <p>
                  {x.address_line}, {x.city_or_area}, {x.district}
                </p>
              </article>
            ))}
          </>
        )}
      </Read>
      <h2>Add an address</h2>
      <form
        className="buyer-form buyer-panel"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget,
            body = Object.fromEntries(
              [...new FormData(form)]
                .filter(([, v]) => String(v).trim())
                .map(([k, v]) => [k, String(v).trim()]),
            );
          a.run("/buyer/addresses", body, () => {
            form.reset();
            s.reload();
          });
        }}
      >
        {[
          ["recipient", "Recipient name", 120],
          ["phone", "Phone number", 32],
          ["district", "District", 100],
          ["cityOrArea", "City or area", 120],
          ["addressLine", "Address details", 250],
          ["landmark", "Landmark (optional)", 250],
        ].map(([k, t, m]) => (
          <label key={k}>
            {t}
            <input
              name={k}
              maxLength={m}
              required={k !== "landmark"}
              type={k === "phone" ? "tel" : "text"}
            />
          </label>
        ))}
        <Feedback a={a} />
        <button className="primary" disabled={a.busy}>
          Save address
        </button>
      </form>
    </AccountLayout>
  );
}
export function Support() {
  const [offset, setOffset] = useState(0),
    s = useRead(pagePath("/support/cases", offset));
  return (
    <AccountLayout title="Support centre">
      <Link className="primary" to="/account/support/new">
        Open a case
      </Link>
      <Read state={s}>
        {(d) => (
          <>
            {!d.items.length && <p>No support cases yet.</p>}
            {d.items.map((c) => (
              <article className="buyer-panel" key={c.id}>
                <h3>
                  <Link to={"/account/support/" + c.id}>{c.subject}</Link>
                </h3>
                <p>
                  {label(c.category)} · {label(c.status)} · {label(c.priority)}
                </p>
                <small>{date(c.updatedAt)}</small>
              </article>
            ))}
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </AccountLayout>
  );
}
export function NewCase() {
  const [params] = useSearchParams(),
    group = params.get("group") || "",
    [category, setCategory] = useState(group ? "order" : "general"),
    a = useWrite(),
    nav = useNavigate();
  return (
    <AccountLayout title="Open a support case">
      <form
        className="buyer-panel buyer-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          let body;
          try {
            body = supportPayload(
              category,
              f.get("subject"),
              f.get("description"),
              group || f.get("reference"),
            );
          } catch (err) {
            return window.alert(err.message);
          }
          a.run("/support/cases", body, (d) =>
            nav("/account/support/" + d.case.id),
          );
        }}
      >
        <label>
          Category
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {(group
              ? ["general", "order", "payment", "delivery"]
              : ["general", "product", "seller"]
            ).map((x) => (
              <option key={x} value={x}>
                {label(x)}
              </option>
            ))}
          </select>
        </label>
        {!group && ["product", "seller"].includes(category) && (
          <label>
            {category === "product" ? "Product ID" : "Seller ID"}
            <input name="reference" required />
          </label>
        )}
        {group && category !== "general" && (
          <p className="muted">Linked to selected seller order.</p>
        )}
        <label>
          Subject
          <input name="subject" required maxLength={160} />
        </label>
        <label>
          Description
          <textarea name="description" required maxLength={4000} rows={5} />
        </label>
        <Feedback a={a} />
        <button className="primary" disabled={a.busy}>
          Submit case
        </button>
      </form>
      <p className="muted">
        For an order, payment or delivery issue, open the case from the relevant
        order page.
      </p>
    </AccountLayout>
  );
}
export function CaseDetail() {
  const { id } = useParams();
  return <CaseDetailInner key={id} id={id} />;
}
function CaseDetailInner({ id }) {
  const path = "/support/cases/" + encodeURIComponent(id),
    s = useRead(path),
    [offset, setOffset] = useState(0),
    messages = useRead(pagePath(path + "/messages", offset)),
    a = useWrite();
  return (
    <AccountLayout title="Support case">
      <Link to="/account/support">← All cases</Link>
      <Read state={s}>
        {(d) => (
          <>
            <article className="buyer-panel">
              <h2>{d.case.subject}</h2>
              <p>{d.case.description}</p>
              <p>
                Status: {label(d.case.status)} · Priority:{" "}
                {label(d.case.priority)}
              </p>
              {d.case.resolution && <p>Resolution: {d.case.resolution}</p>}
            </article>
            <h2>Conversation</h2>
            <Read state={messages}>
              {(m) => (
                <>
                  {!m.items.length && <p>No messages yet.</p>}
                  {m.items.map((x) => (
                    <article
                      className={
                        "buyer-panel " + (x.mine ? "buyer-unread" : "")
                      }
                      key={x.id}
                    >
                      <strong>{x.mine ? "You" : label(x.authorRole)}</strong>
                      <p>{x.body}</p>
                      <small>{date(x.createdAt)}</small>
                    </article>
                  ))}
                  <Pager
                    offset={offset}
                    setOffset={setOffset}
                    more={m.hasMore}
                  />
                </>
              )}
            </Read>
            <button
              className="secondary"
              onClick={() => {
                s.reload();
                messages.reload();
              }}
            >
              Refresh conversation
            </button>
            {["open", "reviewing"].includes(d.case.status) && (
              <form
                className="buyer-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    body = new FormData(form).get("body").trim();
                  if (body)
                    a.run(path + "/messages", { body }, () => {
                      form.reset();
                      messages.reload();
                    });
                }}
              >
                <label>
                  Message
                  <textarea name="body" maxLength={4000} rows={4} required />
                </label>
                <Feedback a={a} />
                <button className="primary" disabled={a.busy}>
                  Send message
                </button>
              </form>
            )}
          </>
        )}
      </Read>
    </AccountLayout>
  );
}
