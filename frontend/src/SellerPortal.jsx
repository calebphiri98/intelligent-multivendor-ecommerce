import { ManagementTable, StatusBadge } from "./ManagementTable.jsx";
import { WorkspaceNavigation } from "./WorkspaceNavigation.jsx";
import { AccountSecurity } from "./AccountSecurity.jsx";
import React, { useEffect, useRef, useState } from "react";
import {
  Routes,
  Route,
  Link,
  NavLink,
  Navigate,
  useParams,
  useNavigate,
} from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { request, roleHome, money } from "./api.js";
import { pagePath } from "./account.js";
import {
  price,
  skuPayload,
  stockPayload,
  nextSellerStatus,
  transitionPayload,
  moveImage,
} from "./seller.js";
const products = "/seller/products",
  orders = "/seller/orders",
  cases = "/support/cases";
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
  return { run, busy, error, notice };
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
function Profile({ s }) {
  const a = useAction();
  return (
    <Read s={s}>
      {({ seller: p }) => (
        <>
          <h1>Business profile</h1>
          <p>
            Approval:{" "}
            <strong className="seller-state">{label(p.status)}</strong>
          </p>
          {p.review_note && <p className="notice">{p.review_note}</p>}
          <form
            className="buyer-panel buyer-form"
            key={p.updated_at}
            onSubmit={(e) => {
              e.preventDefault();
              const f = values(e);
              a.run(
                "/sellers/me",
                () => ({
                  businessName: f.businessName.trim(),
                  district: f.district.trim(),
                  description: f.description.trim(),
                  contactPhone: f.contactPhone.trim() || null,
                  contactEmail: f.contactEmail.trim() || null,
                  locationDetails: f.locationDetails.trim() || null,
                }),
                s.reload,
                "PATCH",
              );
            }}
          >
            <Field
              name="businessName"
              title="Business name"
              initial={p.business_name}
              maxLength={160}
            />
            <Field
              name="district"
              title="District"
              initial={p.district}
              maxLength={100}
            />
            <label>
              Description
              <textarea
                name="description"
                rows={4}
                maxLength={2000}
                defaultValue={p.description || ""}
              />
            </label>
            <Field
              name="contactPhone"
              title="Business phone"
              initial={p.contact_phone}
              required={false}
              maxLength={32}
            />
            <Field
              name="contactEmail"
              title="Business email"
              initial={p.contact_email}
              required={false}
              type="email"
              maxLength={254}
            />
            <Field
              name="locationDetails"
              title="Location details"
              initial={p.location_details}
              required={false}
              maxLength={500}
            />
            <Feedback a={a} />
            <button className="primary" disabled={a.busy}>
              Save business profile
            </button>
          </form>
          {p.status === "rejected" && (
            <button
              className="secondary"
              disabled={a.busy}
              onClick={() => a.run("/sellers/me/resubmit", {}, s.reload)}
            >
              Resubmit application
            </button>
          )}
        </>
      )}
    </Read>
  );
}
function Report({ overview = false }) {
  const [filters, setFilters] = useState({}),
    s = useRead("/seller/reports/summary?" + new URLSearchParams(filters));
  return (
    <>
      <h1>{overview ? "Seller overview" : "Sales reports"}</h1>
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
              · {d.from} to {d.to}. Order allocations are not payouts or profit.
            </p>
            <div className="seller-metrics">
              {[
                ["Paid order value", money(d.financial.amount)],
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
                  <Link to={"/seller/products/" + x.productId}>{x.name}</Link> ·{" "}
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
function ProductList() {
  const [offset, setOffset] = useState(0),
    [status, setStatus] = useState(""),
    s = useRead(pagePath(products, offset, status ? { status } : {}));
  return (
    <>
      <div className="sectiontitle">
        <h1>Products</h1>
        <Link className="primary" to="/seller/products/new">
          New product
        </Link>
      </div>
      <label className="buyer-form">
        Listing status
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setOffset(0);
          }}
        >
          {["", "draft", "pending", "published", "rejected", "archived"].map(
            (x) => (
              <option key={x} value={x}>
                {x ? label(x) : "All statuses"}
              </option>
            ),
          )}
        </select>
      </label>
      <Read s={s}>
        {(d) => (
          <>
            <ManagementTable
              headers={["Product", "Status", "Variants", "Action"]}
              empty={!d.items.length}
            >
              {d.items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>
                  </td>
                  <td>
                    <StatusBadge value={p.status} />
                  </td>
                  <td>{p.skus?.length || 0}</td>
                  <td>
                    <Link to={"/seller/products/" + p.id}>Manage product</Link>
                  </td>
                </tr>
              ))}
            </ManagementTable>
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
    </>
  );
}
function SkuFields() {
  return (
    <>
      <Field name="skuCode" title="SKU code" maxLength={80} />
      <Field
        name="label"
        title="Variant label"
        initial="Default"
        maxLength={100}
      />
      <Field
        name="optionName"
        title="Option name (e.g. Colour)"
        maxLength={60}
        required={false}
      />
      <Field
        name="optionValue"
        title="Option value (e.g. Black)"
        maxLength={200}
        required={false}
      />
      <Field name="price" title="Price (MWK)" inputMode="decimal" />
      <Field
        name="salePrice"
        title="Sale price (optional)"
        required={false}
        inputMode="decimal"
      />
      <Field
        name="stock"
        title="Initial stock"
        type="number"
        initial="0"
        min="0"
        max="100000000"
        step="1"
      />
    </>
  );
}
function CategoryCreator({ onCreated }) {
  const a = useAction();
  return (
    <form
      className="buyer-panel buyer-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = values(e),
          form = e.currentTarget;
        a.run("/seller/categories", { name: f.name.trim() }, (r) => {
          form.reset();
          onCreated?.(r.category);
        });
      }}
    >
      <h2>Create category</h2>
      <Field name="name" title="Category name" maxLength={100} />
      <p className="muted">
        Shared with all sellers. The system generates the slug and checks
        duplicates. No approval is needed.
      </p>
      <Feedback a={a} />
      <button className="primary" disabled={a.busy}>
        Create category
      </button>
    </form>
  );
}
function ProductForm({ p = null, reload }) {
  const cats = useRead("/categories", true),
    a = useAction(),
    nav = useNavigate(),
    [extra, setExtra] = useState([]),
    [selected, setSelected] = useState(p?.category_id || ""),
    [show, setShow] = useState(false);
  return (
    <Read s={cats}>
      {(d) => {
        const items = [
          ...new Map([...d.items, ...extra].map((c) => [c.id, c])).values(),
        ];
        return (
          <>
            <form
              className="buyer-panel buyer-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = values(e);
                a.run(
                  p ? products + "/" + enc(p.id) : products,
                  () => ({
                    name: f.name.trim(),
                    categoryId: f.categoryId,
                    brand: f.brand.trim() || null,
                    description: f.description.trim(),
                    ...(!p ? { skus: [skuPayload(f)] } : {}),
                  }),
                  p ? reload : (r) => nav("/seller/products/" + r.product.id),
                  p ? "PATCH" : "POST",
                );
              }}
            >
              <Field name="name" title="Product name" initial={p?.name} />
              <label>
                Category
                <select
                  required
                  name="categoryId"
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <option value="">Select category</option>
                  {items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="secondary"
                onClick={() => setShow((v) => !v)}
              >
                {show ? "Hide category creation" : "+ Create new category"}
              </button>
              <Field
                name="brand"
                title="Brand (optional)"
                initial={p?.brand}
                required={false}
                maxLength={120}
              />
              <label>
                Description
                <textarea
                  name="description"
                  rows={4}
                  maxLength={5000}
                  defaultValue={p?.description || ""}
                />
              </label>
              {!p && (
                <>
                  <h2>First variant</h2>
                  <SkuFields />
                </>
              )}
              {p && (
                <p className="muted">
                  Editing listing details returns the product to draft; submit
                  it for moderation again.
                </p>
              )}
              <Feedback a={a} />
              <button className="primary" disabled={a.busy || !items.length}>
                {p ? "Save listing" : "Create draft"}
              </button>
            </form>
            {show && (
              <CategoryCreator
                onCreated={(c) => {
                  setExtra((v) => [...v, c]);
                  setSelected(c.id);
                  setShow(false);
                }}
              />
            )}
          </>
        );
      }}
    </Read>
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
function Images({ p, reload }) {
  const path = products + "/" + enc(p.id) + "/images",
    a = useAction(),
    [file, setFile] = useState(null);
  return (
    <div className="buyer-panel">
      <h2>Product images</h2>
      <p className="muted">
        JPEG, PNG or WebP, maximum 5 MB each. First image is the cover. Image
        changes return the listing to draft.
      </p>
      <form
        className="buyer-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          if (file)
            a.run(
              path,
              undefined,
              () => {
                form.reset();
                setFile(null);
                reload();
              },
              "POST",
              { rawImage: file },
            );
        }}
      >
        <label>
          Choose image
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </label>
        <button
          className="primary"
          disabled={a.busy || !file || p.images.length >= 8}
        >
          Upload image
        </button>
      </form>
      <Feedback a={a} />
      <div className="seller-images">
        {p.images.map((im, i) => (
          <article key={im.id} className="buyer-panel">
            <ImagePreview path={path + "/" + enc(im.id)} alt={im.alt_text} />
            <p>{i === 0 ? "Cover image" : `Image ${i + 1}`}</p>
            <form
              className="buyer-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = values(e);
                a.run(
                  path + "/" + enc(im.id),
                  { altText: f.altText.trim() },
                  reload,
                  "PATCH",
                );
              }}
            >
              <Field
                name="altText"
                title="Alternative text"
                initial={im.alt_text}
                required={false}
                maxLength={300}
              />
              <button className="secondary" disabled={a.busy}>
                Save description
              </button>
            </form>
            <div className="shopping-actions">
              <button
                className="secondary"
                disabled={a.busy || i === 0}
                onClick={() =>
                  a.run(
                    path + "/order",
                    {
                      ids: moveImage(
                        p.images.map((x) => x.id),
                        i,
                        -1,
                      ),
                    },
                    reload,
                    "PUT",
                  )
                }
              >
                Earlier
              </button>
              <button
                className="secondary"
                disabled={a.busy || i === p.images.length - 1}
                onClick={() =>
                  a.run(
                    path + "/order",
                    {
                      ids: moveImage(
                        p.images.map((x) => x.id),
                        i,
                        1,
                      ),
                    },
                    reload,
                    "PUT",
                  )
                }
              >
                Later
              </button>
              <button
                className="secondary"
                disabled={a.busy}
                onClick={() => {
                  if (confirm("Delete this image?"))
                    a.run(path + "/" + enc(im.id), undefined, reload, "DELETE");
                }}
              >
                Delete
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
function SkuEditor({ k, path, reload }) {
  const a = useAction(),
    [show, setShow] = useState(false);
  return (
    <article className="buyer-panel">
      <h3>
        {k.label} · {k.sku_code}
      </h3>
      <p>
        {money(k.price)} · {k.stock} in stock ·{" "}
        {k.active ? "Active" : "Inactive"}
      </p>
      <form
        className="buyer-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = values(e);
          a.run(
            path,
            () => {
              const p = price(f.price),
                sale = f.salePrice.trim() ? price(f.salePrice) : null;
              if (sale !== null && Number(sale) >= Number(p))
                throw new Error("Sale price must be lower than regular price.");
              return {
                label: f.label.trim(),
                price: p,
                salePrice: sale,
                active: f.active === "true",
              };
            },
            reload,
            "PATCH",
          );
        }}
      >
        <Field
          name="label"
          title="Variant label"
          initial={k.label}
          maxLength={100}
        />
        <Field name="price" title="Price" initial={k.price} />
        <Field
          name="salePrice"
          title="Sale price"
          initial={k.sale_price}
          required={false}
        />
        <label>
          Status
          <select name="active" defaultValue={String(k.active)}>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
        <button className="secondary" disabled={a.busy}>
          Save variant
        </button>
      </form>
      <form
        className="buyer-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = values(e);
          a.run(
            path + "/stock",
            () => stockPayload(k.stock, f.newStock, f.reason),
            reload,
          );
        }}
      >
        <Field
          name="newStock"
          title="New stock quantity"
          initial={k.stock}
          type="number"
          min="0"
          max="100000000"
          step="1"
        />
        <Field name="reason" title="Reason for adjustment" maxLength={500} />
        <button className="primary" disabled={a.busy}>
          Adjust stock
        </button>
      </form>
      <Feedback a={a} />
      <button className="secondary" onClick={() => setShow((v) => !v)}>
        {show ? "Hide" : "View"} stock history
      </button>
      {show && <History path={path + "/history"} />}
    </article>
  );
}
function History({ path }) {
  const [offset, setOffset] = useState(0),
    s = useRead(pagePath(path, offset));
  return (
    <Read s={s}>
      {(d) => (
        <>
          {d.items.map((h) => (
            <p key={h.id}>
              {date(h.occurred_at)} · {h.before_qty} → {h.after_qty} ·{" "}
              {h.reason}
            </p>
          ))}
          {!d.items.length && <p>No stock movements on this page.</p>}
          <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
        </>
      )}
    </Read>
  );
}
function Inventory({ p, reload }) {
  const path = products + "/" + enc(p.id) + "/skus",
    s = useRead(path),
    a = useAction();
  return (
    <>
      <h2>Inventory and variants</h2>
      <p className="muted">
        Changes to variant details may return the product to draft. Use distinct
        option combinations for different variants.
      </p>
      <Read s={s}>
        {(d) => (
          <>
            {d.items.map((k) => (
              <SkuEditor
                key={k.id + ":" + k.updated_at + ":" + k.stock}
                k={k}
                path={path + "/" + enc(k.id)}
                reload={reload}
              />
            ))}
          </>
        )}
      </Read>
      <form
        className="buyer-panel buyer-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = values(e),
            form = e.currentTarget;
          a.run(
            path,
            () => skuPayload(f),
            () => {
              form.reset();
              reload();
            },
          );
        }}
      >
        <h2>Add variant</h2>
        <SkuFields />
        <Feedback a={a} />
        <button className="primary" disabled={a.busy}>
          Add variant
        </button>
      </form>
    </>
  );
}
function ProductManage() {
  const { id } = useParams(),
    path = products + "/" + enc(id),
    s = useRead(path),
    a = useAction();
  return (
    <>
      <Link to="/seller/products">← Products</Link>
      <Read s={s}>
        {({ product: p }) => (
          <>
            <h1>{p.name}</h1>
            <p className="seller-state">{label(p.status)}</p>
            {p.moderation_note && <p className="notice">{p.moderation_note}</p>}
            <Feedback a={a} />
            {p.status !== "archived" ? (
              <>
                <div className="shopping-actions">
                  {["draft", "rejected"].includes(p.status) && (
                    <button
                      className="primary"
                      disabled={a.busy}
                      onClick={() => a.run(path + "/submit", {}, s.reload)}
                    >
                      Submit for approval
                    </button>
                  )}
                  <button
                    className="secondary"
                    disabled={a.busy}
                    onClick={() => {
                      if (confirm("Archive this product?"))
                        a.run(path + "/archive", {}, s.reload);
                    }}
                  >
                    Archive product
                  </button>
                </div>
                <ProductForm key={p.updated_at} p={p} reload={s.reload} />
                <Images p={p} reload={s.reload} />
                <Inventory p={p} reload={s.reload} />
              </>
            ) : (
              <p>Archived listings cannot be edited.</p>
            )}
          </>
        )}
      </Read>
    </>
  );
}
function OrderList() {
  const [offset, setOffset] = useState(0),
    s = useRead(pagePath(orders, offset));
  return (
    <>
      <h1>Seller orders</h1>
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
                    <Link to={"/seller/orders/" + g.id}>View order</Link>
                  </td>
                </tr>
              ))}
            </ManagementTable>
            <Pager
              offset={offset}
              setOffset={setOffset}
              more={d.hasMore ?? d.items.length === 20}
            />
          </>
        )}
      </Read>
    </>
  );
}
function OrderDetail() {
  const { id } = useParams(),
    path = "/seller/order-groups/" + enc(id) + "/fulfilment",
    s = useRead(path),
    a = useAction();
  return (
    <>
      <Link to="/seller/orders">← Orders</Link>
      <h1>Order fulfilment</h1>
      <Read s={s}>
        {({ group: g }) => {
          const next = nextSellerStatus(g);
          return (
            <>
              <article className="buyer-panel">
                <h2>{label(g.status)}</h2>
                <p>
                  {label(g.fulfillment_method)} ·{" "}
                  {g.payment_eligible
                    ? "Verified payment eligible in current environment"
                    : "Payment not eligible in current environment"}
                </p>
                {g.items?.map((i) => (
                  <p key={i.id}>
                    {i.product_name} × {i.quantity} · {money(i.line_total)}
                  </p>
                ))}
                <strong>{money(g.total)}</strong>
                <h3>Delivery / collection contact</h3>
                <p>
                  {g.recipient} · {g.phone}
                </p>
                <p>
                  {g.address_line}, {g.city_or_area}, {g.district}
                  {g.landmark ? ` · ${g.landmark}` : ""}
                </p>
                {g.shipment && (
                  <p>
                    Carrier: {g.shipment.carrier} · Tracking:{" "}
                    {g.shipment.tracking_reference || "—"} · Dispatched:{" "}
                    {date(g.shipment.dispatched_at)}
                  </p>
                )}
              </article>
              <article className="buyer-panel">
                <h2>Update fulfilment</h2>
                {next ? (
                  <form
                    className="buyer-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = values(e);
                      if (confirm("Confirm this order status change?"))
                        a.run(
                          path,
                          () =>
                            transitionPayload(
                              g,
                              f.carrier || "",
                              f.tracking || "",
                            ),
                          s.reload,
                        );
                    }}
                  >
                    {next === "dispatched" && (
                      <>
                        <Field name="carrier" title="Carrier" maxLength={120} />
                        <Field
                          name="tracking"
                          title="Tracking reference (optional)"
                          maxLength={120}
                          required={false}
                        />
                      </>
                    )}
                    <button className="primary" disabled={a.busy}>
                      Mark {next}
                    </button>
                  </form>
                ) : (
                  <p>
                    {g.status === "ready" &&
                    g.fulfillment_method === "collection"
                      ? "Awaiting buyer collection confirmation."
                      : g.status === "dispatched"
                        ? "Awaiting buyer receipt confirmation."
                        : "No seller transition available."}
                  </p>
                )}
                <Feedback a={a} />
                <button className="secondary" onClick={s.reload}>
                  Refresh order
                </button>
              </article>
              <article className="buyer-panel">
                <h2>Status history</h2>
                {g.history?.map((h, i) => (
                  <p key={i}>
                    {label(h.to_status)} · {date(h.changed_at)}
                  </p>
                ))}
              </article>
            </>
          );
        }}
      </Read>
    </>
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
function Support() {
  const [offset, setOffset] = useState(0),
    s = useRead(pagePath(cases, offset)),
    a = useAction(),
    nav = useNavigate();
  return (
    <>
      <h1>Support centre</h1>
      <Read s={s}>
        {(d) => (
          <>
            {d.items.map((c) => (
              <article key={c.id} className="buyer-panel">
                <Link to={"/seller/support/" + c.id}>{c.subject}</Link>
                <p>
                  {label(c.status)} · {label(c.priority)}
                </p>
              </article>
            ))}
            {!d.items.length && <p>No cases on this page.</p>}
            <Pager offset={offset} setOffset={setOffset} more={d.hasMore} />
          </>
        )}
      </Read>
      <form
        className="buyer-panel buyer-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = values(e);
          a.run(
            cases,
            {
              category: "general",
              subject: f.subject.trim(),
              description: f.description.trim(),
            },
            (d) => nav("/seller/support/" + d.case.id),
          );
        }}
      >
        <h2>Open a private support case</h2>
        <Field name="subject" title="Subject" maxLength={160} />
        <label>
          Description
          <textarea name="description" required maxLength={4000} />
        </label>
        <Feedback a={a} />
        <button className="primary" disabled={a.busy}>
          Submit case
        </button>
      </form>
    </>
  );
}
function Case() {
  const { id } = useParams(),
    path = cases + "/" + enc(id),
    s = useRead(path),
    [offset, setOffset] = useState(0),
    m = useRead(pagePath(path + "/messages", offset)),
    a = useAction();
  return (
    <>
      <Link to="/seller/support">← Support</Link>
      <Read s={s}>
        {(d) => (
          <>
            <h1>{d.case.subject}</h1>
            <article className="buyer-panel">
              <p>{d.case.description}</p>
              <p>
                {label(d.case.status)} · {label(d.case.priority)}
              </p>
              {d.case.resolution && <p>{d.case.resolution}</p>}
            </article>
            <h2>Conversation</h2>
            <Read s={m}>
              {(r) => (
                <>
                  {r.items.map((x) => (
                    <article key={x.id} className="buyer-panel">
                      <strong>{x.mine ? "You" : label(x.authorRole)}</strong>
                      <p>{x.body}</p>
                      <small>{date(x.createdAt)}</small>
                    </article>
                  ))}
                  <Pager
                    offset={offset}
                    setOffset={setOffset}
                    more={r.hasMore}
                  />
                </>
              )}
            </Read>
            <button
              className="secondary"
              onClick={() => {
                m.reload();
                s.reload();
              }}
            >
              Refresh
            </button>
            {["open", "reviewing"].includes(d.case.status) && (
              <form
                className="buyer-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = values(e),
                    form = e.currentTarget;
                  a.run(path + "/messages", { body: f.body.trim() }, () => {
                    form.reset();
                    m.reload();
                  });
                }}
              >
                <label>
                  Message
                  <textarea name="body" required maxLength={4000} />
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
    </>
  );
}
function Categories() {
  const cats = useRead("/categories", true),
    [q, setQ] = useState("");
  return (
    <>
      <h1>Categories</h1>
      <p>Create a shared category immediately or use an existing one.</p>
      <Read s={cats}>
        {(d) => (
          <>
            <CategoryCreator onCreated={cats.reload} />
            <h2>Available categories</h2>
            <div className="management-toolbar">
              <label className="management-search">
                Search categories
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Category name"
                />
              </label>
            </div>
            <ManagementTable
              headers={["Category", "Slug"]}
              empty={
                !d.items.some((c) =>
                  c.name.toLowerCase().includes(q.trim().toLowerCase()),
                )
              }
            >
              {d.items
                .filter((c) =>
                  c.name.toLowerCase().includes(q.trim().toLowerCase()),
                )
                .map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.name}</strong>
                    </td>
                    <td>{c.slug}</td>
                  </tr>
                ))}
            </ManagementTable>
          </>
        )}
      </Read>
    </>
  );
}
function Workspace() {
  const s = useRead("/sellers/me");
  return (
    <Read s={s}>
      {({ seller }) => {
        const approved = seller.status === "approved";
        const links = [
          ["/seller", "Overview"],
          ["/seller/profile", "Business profile"],
          ...(approved
            ? [
                ["/seller/products", "Products & inventory"],
                ["/seller/categories", "Categories"],
                ["/seller/orders", "Orders"],
                ["/seller/reports", "Sales reports"],
              ]
            : []),
          ["/seller/notifications", "Notifications"],
          ["/seller/support", "Support centre"],
          ["/seller/security", "Account security"],
        ];
        return (
          <section className="section buyer-workspace seller-workspace omni-workspace seller-workspace">
            <WorkspaceNavigation
              className="buyer-sidebar"
              aria-label="Seller workspace navigation"
            >
              <strong>Seller workspace</strong>
              {links.map(([to, n]) => (
                <NavLink key={to} to={to} end={to === "/seller"}>
                  {n}
                </NavLink>
              ))}
            </WorkspaceNavigation>
            <div className="buyer-content">
              <div className="seller-business">
                <strong>{seller.business_name}</strong>
                <span className="seller-state">{label(seller.status)}</span>
                <button className="textbutton" onClick={s.reload}>
                  Refresh approval
                </button>
              </div>
              <Routes>
                <Route
                  index
                  element={approved ? <Report overview /> : <Profile s={s} />}
                />
                <Route path="profile" element={<Profile s={s} />} />
                <Route path="notifications" element={<Notifications />} />
                <Route path="support" element={<Support />} />
                <Route path="support/:id" element={<Case />} />
                {approved && (
                  <>
                    <Route path="products" element={<ProductList />} />
                    <Route path="categories" element={<Categories />} />
                    <Route
                      path="products/new"
                      element={
                        <>
                          <h1>Create product</h1>
                          <ProductForm />
                        </>
                      }
                    />
                    <Route path="products/:id" element={<ProductManage />} />
                    <Route path="orders" element={<OrderList />} />
                    <Route path="orders/:id" element={<OrderDetail />} />
                    <Route path="reports" element={<Report />} />
                  </>
                )}
                <Route path="security" element={<AccountSecurity />} />
                <Route path="*" element={<Navigate to="/seller" replace />} />
              </Routes>
            </div>
          </section>
        );
      }}
    </Read>
  );
}
export function SellerPortal() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!user.roles.includes("seller"))
    return <Navigate to={roleHome(user.roles)} replace />;
  return <Workspace key={user.id} />;
}
