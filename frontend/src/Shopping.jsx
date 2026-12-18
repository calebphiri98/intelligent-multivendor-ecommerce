import "./order-management.css";
import { ManagementTable } from "./ManagementTable.jsx";
import { Recommendations } from "./Recommendations.jsx";
import { useBehaviourEvent } from "./useBehaviourEvent.js";
import { GroupTracking } from "./BuyerAccount.jsx";
import React, { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { request, money, imagePath, roleHome } from "./api.js";
import {
  validQuantity,
  checkoutPayload,
  paymentLink,
  readPending,
  savePending,
  clearPending,
} from "./shopping.js";
const refresh = () =>
  window.dispatchEvent(new Event("marketplace-shopping-change"));
const isBuyer = (u) => u?.roles?.includes("buyer");
function useResource(path, privateData = true) {
  const { user, authenticated } = useAuth(),
    fn = useRef(authenticated);
  fn.current = authenticated;
  const [version, setVersion] = useState(0),
    [state, setState] = useState({ loading: true, data: null, error: "" });
  const owner = privateData ? user?.id : "public";
  useEffect(() => {
    if (!owner || !path) return;
    let active = true;
    const c = new AbortController();
    setState({ loading: true, data: null, error: "" });
    (privateData
      ? fn.current(path, { signal: c.signal })
      : request(path, { signal: c.signal })
    )
      .then((data) => {
        if (active) setState({ loading: false, data, error: "" });
      })
      .catch((e) => {
        if (active) setState({ loading: false, data: null, error: e.message });
      });
    return () => {
      active = false;
      c.abort();
    };
  }, [owner, path, privateData, version]);
  return {
    ...state,
    reload: () => setVersion((v) => v + 1),
    replace: (data) => setState({ loading: false, data, error: "" }),
  };
}
function Result({ state, children }) {
  return state.loading ? (
    <p role="status" className="status">
      Loading…
    </p>
  ) : state.error ? (
    <div role="alert" className="status">
      <p>{state.error}</p>
      <button className="secondary" onClick={state.reload}>
        Try again
      </button>
    </div>
  ) : (
    children
  );
}
function ErrorText({ error }) {
  return error ? (
    <p role="alert" className="error">
      {error}
    </p>
  ) : null;
}
function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    lock = useRef(false);
  async function run(fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message || "Unable to complete request.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function BuyerOnly({ children }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!isBuyer(user)) return <Navigate to={roleHome(user.roles)} replace />;
  return <React.Fragment key={user.id}>{children}</React.Fragment>;
}
export function ShoppingLinks() {
  const { user } = useAuth();
  return isBuyer(user) ? (
    <BuyerLinks key={user.id} />
  ) : !user ? (
    <Link to="/cart">Cart</Link>
  ) : null;
}
function BuyerLinks() {
  const cart = useResource("/buyer/cart"),
    saved = useResource("/buyer/wishlist");
  const reload = useRef(null);
  reload.current = () => {
    cart.reload();
    saved.reload();
  };
  useEffect(() => {
    const fn = () => reload.current();
    window.addEventListener("marketplace-shopping-change", fn);
    return () => window.removeEventListener("marketplace-shopping-change", fn);
  }, []);
  return (
    <>
      <Link to="/wishlist">
        Wishlist{saved.data ? ` (${saved.data.items.length})` : ""}
      </Link>
      <Link to="/cart">
        Cart{cart.data ? ` (${cart.data.totalQuantity})` : ""}
      </Link>
      <Link to="/account/orders">Orders</Link>
    </>
  );
}
function Picture({ productId, imageId, name }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="product-image">
      {imageId && !failed ? (
        <img
          src={imagePath(productId, imageId)}
          alt={name || "Product"}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>No image available</span>
      )}
    </div>
  );
}
export function ProductDetail() {
  const { id } = useParams();
  return <DetailInner key={id} id={id} />;
}
function DetailInner({ id }) {
  const state = useResource("/products/" + encodeURIComponent(id), false);
  useBehaviourEvent(
    "view",
    id,
    !state.loading && !state.error && state.data?.product?.id === id,
  );
  return (
    <section className="section omni-product-detail">
      <Link to="/shop">← Back to shop</Link>
      <Result state={state}>
        {state.data?.product && (
          <>
            <PurchasePanel product={state.data.product} />
            <Recommendations productId={id} />
          </>
        )}
      </Result>
    </section>
  );
}
function PurchasePanel({ product: p }) {
  const { user, authenticated } = useAuth(),
    action = useAction();
  const [skuId, setSkuId] = useState(""),
    [qty, setQty] = useState("1"),
    [image, setImage] = useState(""),
    [message, setMessage] = useState("");
  const skus = p.skus || [],
    sku = skus.find((s) => s.id === skuId) || skus[0],
    images = p.images || [],
    activeImage = image || images[0]?.id;
  const buyer = isBuyer(user);
  return (
    <div className="detail">
      <div>
        <Picture
          key={activeImage || p.id}
          productId={p.id}
          imageId={activeImage}
          name={p.name}
        />
        {images.length > 1 && (
          <div className="thumbs">
            {images.map((i, n) => (
              <button
                key={i.id}
                className="secondary"
                aria-label={`View image ${n + 1}`}
                aria-pressed={i.id === activeImage}
                onClick={() => setImage(i.id)}
              >
                <Picture
                  productId={p.id}
                  imageId={i.id}
                  name={`${p.name} image ${n + 1}`}
                />
              </button>
            ))}
          </div>
        )}
      </div>
      <div>
        <p className="eyebrow">{p.business_name}</p>
        <h1>{p.name}</h1>
        <h2>{money(sku ? (sku.sale_price ?? sku.price) : p.min_price)}</h2>
        <p className="muted">{p.description || "No description provided."}</p>
        {sku ? (
          <div className="shopping-form">
            <label>
              Variant
              <select
                value={sku.id}
                onChange={(e) => {
                  setSkuId(e.target.value);
                  setQty("1");
                  setMessage("");
                }}
              >
                {skus.map((k) => (
                  <option value={k.id} key={k.id}>
                    {k.label || k.sku_code}
                    {Object.keys(k.options || {}).length
                      ? " · " +
                        Object.entries(k.options)
                          .map(([a, b]) => `${a}: ${String(b)}`)
                          .join(", ")
                      : ""}{" "}
                    — {money(k.sale_price ?? k.price)}
                    {Number(k.stock) === 0 ? " (out of stock)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">
              {Number(sku.stock) > 0
                ? `${sku.stock} available`
                : "Out of stock"}
            </p>
            <label>
              Quantity
              <input
                type="number"
                min="1"
                max={Math.min(10000, Number(sku.stock))}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
          </div>
        ) : (
          <p>No available variants.</p>
        )}
        {buyer ? (
          <div className="shopping-actions">
            <button
              className="primary"
              disabled={action.busy || !sku || !validQuantity(qty, sku.stock)}
              onClick={() =>
                action.run(async () => {
                  setMessage("");
                  const cart = await authenticated("/buyer/cart");
                  const previous =
                    cart.items.find((x) => x.sku_id === sku.id)?.quantity || 0;
                  const total = Number(previous) + Number(qty);
                  if (!validQuantity(total, sku.stock))
                    throw new Error(
                      "Your total cart quantity would exceed available stock.",
                    );
                  await authenticated("/buyer/cart/items/" + sku.id, {
                    method: "PUT",
                    body: { quantity: total },
                  });
                  refresh();
                  setMessage("Added to your cart.");
                })
              }
            >
              Add to cart
            </button>
            <button
              className="secondary"
              disabled={action.busy}
              onClick={() =>
                action.run(async () => {
                  setMessage("");
                  await authenticated("/buyer/wishlist/items/" + p.id, {
                    method: "PUT",
                  });
                  refresh();
                  setMessage("Saved to your wishlist.");
                })
              }
            >
              Save to wishlist
            </button>
          </div>
        ) : !user ? (
          <p>
            <Link className="primary" to="/login">
              Sign in to shop
            </Link>
          </p>
        ) : (
          <p className="notice">A buyer account is required to shop.</p>
        )}
        <ErrorText error={action.error} />
        {message && (
          <p className="notice" role="status">
            {message} <Link to="/cart">View cart</Link>
          </p>
        )}
      </div>
    </div>
  );
}
function Quantity({ item, busy, save }) {
  const [value, setValue] = useState(String(item.quantity));
  useEffect(() => setValue(String(item.quantity)), [item.quantity]);
  return (
    <form
      className="quantity"
      onSubmit={(e) => {
        e.preventDefault();
        save(Number(value));
      }}
    >
      <label>
        Quantity
        <input
          aria-label={`Quantity for ${item.name || "item"}`}
          type="number"
          min="1"
          max={Math.min(10000, Number(item.stock) || 1)}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={busy || item.state === "unavailable"}
        />
      </label>
      <button
        className="secondary"
        disabled={
          busy ||
          !validQuantity(value, item.stock) ||
          Number(value) === item.quantity
        }
      >
        Update
      </button>
    </form>
  );
}
export function Cart() {
  const state = useResource("/buyer/cart"),
    { authenticated } = useAuth(),
    action = useAction();
  const change = (item, quantity) =>
    action.run(async () => {
      const result = await authenticated(
        "/buyer/cart/items/" + item.sku_id,
        quantity === null
          ? { method: "DELETE" }
          : { method: "PUT", body: { quantity } },
      );
      state.replace(result);
      refresh();
    });
  return (
    <section className="section">
      <p className="eyebrow">YOUR SHOPPING</p>
      <h1>Shopping cart</h1>
      <ErrorText error={action.error} />
      <Result state={state}>
        {state.data?.items?.length ? (
          <div className="shopping-layout">
            <div className="shopping-list">
              {state.data.items.map((i) => (
                <article className="shopping-row" key={i.sku_id}>
                  <Picture
                    key={i.image_id || i.sku_id}
                    productId={i.product_id}
                    imageId={i.image_id}
                    name={i.name}
                  />
                  <div>
                    <h3>
                      {i.product_id ? (
                        <Link to={"/product/" + i.product_id}>{i.name}</Link>
                      ) : (
                        "Unavailable product"
                      )}
                    </h3>
                    <p className="muted small">
                      {i.business_name} {i.label && " · " + i.label}
                    </p>
                    <strong>{money(i.unit_price)}</strong>
                    {i.state !== "available" && (
                      <p className="error">
                        {i.state === "insufficient_stock"
                          ? "Not enough stock. Reduce quantity."
                          : "This item is no longer available."}
                      </p>
                    )}
                    <Quantity
                      item={i}
                      busy={action.busy}
                      save={(q) => change(i, q)}
                    />
                    <button
                      className="textbutton"
                      disabled={action.busy}
                      onClick={() => change(i, null)}
                    >
                      Remove
                    </button>
                  </div>
                  <strong>{money(i.line_total)}</strong>
                </article>
              ))}
            </div>
            <aside className="shopping-summary">
              <h2>Order summary</h2>
              <p>{state.data.totalQuantity} item(s)</p>
              <h3>{money(state.data.availableSubtotal)}</h3>
              <p className="muted">
                Available subtotal only. Final amount is calculated by the
                server at checkout.
              </p>
              {state.data.checkoutReady ? (
                <Link className="primary" to="/checkout">
                  Proceed to checkout
                </Link>
              ) : (
                <p role="status">Resolve unavailable items first.</p>
              )}
              <Link to="/shop">Continue shopping</Link>
            </aside>
          </div>
        ) : (
          <div className="status">
            <h3>Your cart is empty</h3>
            <Link to="/shop">Explore products</Link>
            <p>
              <Link to="/checkout">Recover an unfinished checkout</Link>
            </p>
          </div>
        )}
      </Result>
    </section>
  );
}
export function Wishlist() {
  const state = useResource("/buyer/wishlist"),
    { authenticated } = useAuth(),
    action = useAction();
  return (
    <section className="section">
      <h1>My wishlist</h1>
      <ErrorText error={action.error} />
      <Result state={state}>
        {state.data?.items?.length ? (
          <div className="products">
            {state.data.items.map((i) => (
              <article className="product" key={i.product_id}>
                <Picture
                  productId={i.product_id}
                  imageId={i.image_id}
                  name={i.name}
                />
                <div className="product-copy">
                  <span className="muted small">{i.business_name}</span>
                  <h3>
                    {i.available ? (
                      <Link to={"/product/" + i.product_id}>{i.name}</Link>
                    ) : (
                      "Unavailable product"
                    )}
                  </h3>
                  <strong>{money(i.min_price)}</strong>
                  <span className="small muted">
                    {i.available && Number(i.available_stock) > 0
                      ? "In stock"
                      : "Unavailable or out of stock"}
                  </span>
                  <button
                    className="secondary"
                    disabled={action.busy}
                    onClick={() =>
                      action.run(async () => {
                        state.replace(
                          await authenticated(
                            "/buyer/wishlist/items/" + i.product_id,
                            { method: "DELETE" },
                          ),
                        );
                        refresh();
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="status">
            No saved products yet. <Link to="/shop">Browse products</Link>
          </div>
        )}
      </Result>
    </section>
  );
}
function AddressForm({ save, busy }) {
  return (
    <form
      className="shopping-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget),
          body = {};
        for (const [k, v] of f)
          if (String(v).trim()) body[k] = String(v).trim();
        save(body);
      }}
    >
      {[
        ["recipient", "Recipient name", 120],
        ["phone", "Phone number", 32],
        ["district", "District", 100],
        ["cityOrArea", "City or area", 120],
        ["addressLine", "Address details", 250],
        ["landmark", "Landmark (optional)", 250],
      ].map(([name, label, max]) => (
        <label key={name}>
          {label}
          <input
            name={name}
            type={name === "phone" ? "tel" : "text"}
            maxLength={max}
            required={name !== "landmark"}
          />
        </label>
      ))}
      <button className="secondary" disabled={busy}>
        Save address
      </button>
    </form>
  );
}
export function Checkout() {
  const { user, authenticated } = useAuth(),
    nav = useNavigate(),
    cart = useResource("/buyer/cart"),
    addresses = useResource("/buyer/addresses"),
    action = useAction();
  const [addressId, setAddressId] = useState(""),
    [fulfillment, setFulfillment] = useState("delivery"),
    [add, setAdd] = useState(false),
    [pending, setPending] = useState(null),
    [storageError, setStorageError] = useState(""),
    [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      setPending(readPending(sessionStorage, user.id));
    } catch (e) {
      setStorageError(e.message);
    } finally {
      setReady(true);
    }
  }, [user.id]);
  const selected = addressId || addresses.data?.items?.[0]?.id || "";
  function submit() {
    action.run(async () => {
      let payload = pending;
      const retry = !!payload;
      if (!payload) {
        payload = checkoutPayload(
          cart.data,
          selected,
          fulfillment,
          crypto.randomUUID(),
        );
        savePending(sessionStorage, user.id, payload);
        setPending(payload);
      }
      let result;
      try {
        result = await authenticated("/buyer/checkout", {
          method: "POST",
          body: payload,
        });
      } catch (e) {
        if (!retry && [400, 409].includes(e.status)) {
          clearPending(sessionStorage, user.id);
          setPending(null);
          cart.reload();
        }
        throw e;
      }
      if (!result?.order?.id)
        throw new Error(
          "Order response incomplete. Retry the same checkout or check your orders.",
        );
      clearPending(sessionStorage, user.id);
      setPending(null);
      refresh();
      nav("/account/orders/" + result.order.id, { replace: true });
    });
  }
  return (
    <section className="section">
      <Link to="/cart">← Back to cart</Link>
      <h1>Checkout</h1>
      <ErrorText error={action.error || storageError} />
      {!ready ? (
        <p>Checking saved checkout…</p>
      ) : pending ? (
        <div className="shopping-summary">
          <h2>Unfinished checkout</h2>
          <p>
            Retry the exact original request to recover the order without
            creating a duplicate. If the request remains unresolved, check your
            orders and contact support before placing a new order.
          </p>
          <button
            className="primary"
            disabled={action.busy || !!storageError}
            onClick={submit}
          >
            Retry original checkout
          </button>
          <Link to="/account/orders">View existing orders</Link>
        </div>
      ) : (
        <div className="shopping-layout">
          <div className="shopping-list">
            <h2>Delivery or collection</h2>
            <div className="shopping-form">
              <label>
                Fulfilment method
                <select
                  value={fulfillment}
                  onChange={(e) => setFulfillment(e.target.value)}
                  disabled={action.busy}
                >
                  <option value="delivery">Delivery</option>
                  <option value="collection">Collection</option>
                </select>
              </label>
            </div>
            <h2>Contact and address</h2>
            <p className="muted">
              An address is required for both delivery and collection in the
              current backend.
            </p>
            <Result state={addresses}>
              <div className="shopping-form">
                {addresses.data?.items?.map((a) => (
                  <label className="address-choice" key={a.id}>
                    <input
                      type="radio"
                      name="address"
                      checked={selected === a.id}
                      onChange={() => setAddressId(a.id)}
                    />
                    <span>
                      <strong>{a.recipient}</strong>
                      <br />
                      {a.phone} · {a.district}, {a.city_or_area}
                      <br />
                      {a.address_line}
                    </span>
                  </label>
                ))}
                <button
                  className="secondary"
                  disabled={action.busy}
                  onClick={() => setAdd((v) => !v)}
                >
                  {add ? "Cancel new address" : "Add an address"}
                </button>
                {(add || !addresses.data?.items?.length) && (
                  <AddressForm
                    busy={action.busy}
                    save={(body) =>
                      action.run(async () => {
                        const d = await authenticated("/buyer/addresses", {
                          method: "POST",
                          body,
                        });
                        setAddressId(d.address.id);
                        addresses.reload();
                        setAdd(false);
                      })
                    }
                  />
                )}
              </div>
            </Result>
          </div>
          <aside className="shopping-summary">
            <h2>Review your order</h2>
            <Result state={cart}>
              {cart.data?.items?.map((i) => (
                <div className="summary-line" key={i.sku_id}>
                  <span>
                    {i.name || "Unavailable"} × {i.quantity}
                  </span>
                  <strong>{money(i.line_total)}</strong>
                </div>
              ))}
              <h3>{money(cart.data?.availableSubtotal)}</h3>
              <p className="muted">
                Estimated item subtotal. Delivery fees, if any, are determined
                by the backend. Payment happens after order creation.
              </p>
              <button
                className="primary"
                disabled={
                  action.busy ||
                  !cart.data?.checkoutReady ||
                  !selected ||
                  addresses.loading ||
                  !!addresses.error ||
                  !!storageError
                }
                onClick={submit}
              >
                Place order
              </button>
            </Result>
          </aside>
        </div>
      )}
    </section>
  );
}
export function Orders() {
  const [offset, setOffset] = useState(0),
    state = useResource(`/buyer/orders?limit=20&offset=${offset}`);
  return (
    <section className="section">
      <h1>My orders</h1>
      <Result state={state}>
        <ManagementTable
          headers={["Order", "Placed", "Status", "Total", "Action"]}
          empty={!state.data?.items?.length}
        >
          {(state.data?.items || []).map((o) => (
            <tr key={o.id}>
              <td>
                <strong>Order {o.reference}</strong>
              </td>
              <td>
                {o.placed_at ? new Date(o.placed_at).toLocaleString() : "—"}
              </td>
              <td>
                <span className="om-status">
                  {String(o.status || "").replaceAll("_", " ")}
                </span>
              </td>
              <td>{money(o.active_total)}</td>
              <td>
                <Link to={"/account/orders/" + o.id}>View / manage order</Link>
              </td>
            </tr>
          ))}
        </ManagementTable>
        <div className="pagination">
          <button
            className="secondary"
            disabled={!offset || state.loading}
            onClick={() => setOffset((v) => Math.max(0, v - 20))}
          >
            Previous
          </button>
          <span>Page {offset / 20 + 1}</span>
          <button
            className="secondary"
            disabled={
              state.loading ||
              state.data?.items?.length !== 20 ||
              offset >= 10000
            }
            onClick={() => setOffset((v) => v + 20)}
          >
            Next
          </button>
        </div>
      </Result>
    </section>
  );
}
function BuyerOrderManagement({ order, onChange }) {
  const { user, authenticated } = useAuth(),
    navigate = useNavigate(),
    action = useAction();
  const [selected, setSelected] = useState("");
  const cart = useResource("/buyer/cart");
  const options = order.management || {};
  const choices = [
    ["edit", "Edit order", options.canEdit],
    ["cancel", "Cancel order", options.canCancel],
    ["delete", "Delete order", options.canDelete],
  ].filter((x) => x[2]);
  const descriptions = {
    edit: "This cancels the original unpaid order and restores its items to your empty cart. Update products, quantities, delivery details and fulfilment method at checkout. Current prices and availability will apply; stock is not reserved until checkout.",
    cancel:
      "This cancels all remaining pending seller orders and releases their reserved stock. The cancelled order will remain in your order history.",
    delete:
      "This cancels any remaining pending seller orders and removes the order from your order history. The marketplace retains the original order and audit records.",
  };
  async function confirm() {
    await action.run(async () => {
      if (selected === "edit" && readPending(sessionStorage, user.id))
        throw new Error(
          "Resolve your saved checkout in the checkout page before editing an order.",
        );
      const base = "/buyer/orders/" + encodeURIComponent(order.id);
      const result = await authenticated(
        base + (selected === "delete" ? "" : "/" + selected),
        {
          method: selected === "delete" ? "DELETE" : "POST",
          ...(selected === "delete" ? {} : { body: {} }),
        },
      );
      if (
        result.outcome !==
        { edit: "returned_to_cart", cancel: "cancelled", delete: "deleted" }[
          selected
        ]
      )
        throw new Error(
          "Unexpected order response. Refresh your orders before retrying.",
        );
      refresh();
      if (selected === "edit") navigate("/cart", { replace: true });
      else if (selected === "delete")
        navigate("/account/orders", { replace: true });
      else {
        setSelected("");
        onChange();
      }
    });
  }
  return (
    <section className="shopping-summary om-panel" aria-label="Manage order">
      <h2>Manage order</h2>
      {choices.length ? (
        <>
          <p className="muted">
            Manage your order before payment is started or fulfilment advances.
          </p>
          {options.checkoutDisabled && (
            <p className="notice">
              Editing is unavailable in the current checkout-disabled
              environment.
            </p>
          )}
          <div className="om-actions">
            {choices.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="secondary"
                disabled={action.busy}
                onClick={() => setSelected(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {selected && (
            <div className="om-confirm">
              <h3>{choices.find((x) => x[0] === selected)?.[1]}</h3>
              <p>{descriptions[selected]}</p>
              {selected === "edit" &&
                (cart.loading ||
                  cart.error ||
                  !Array.isArray(cart.data?.items) ||
                  cart.data.items.length > 0) && (
                  <p className="notice">
                    {cart.loading
                      ? "Checking cart…"
                      : cart.error
                        ? "Unable to check cart."
                        : !Array.isArray(cart.data?.items)
                          ? "Cart unavailable."
                          : "Your cart must be empty first."}{" "}
                    <Link to="/cart">View cart</Link>
                  </p>
                )}
              <div className="om-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={
                    action.busy ||
                    (selected === "edit" &&
                      (cart.loading ||
                        !!cart.error ||
                        !Array.isArray(cart.data?.items) ||
                        cart.data.items.length > 0))
                  }
                  onClick={confirm}
                >
                  {action.busy ? "Working…" : "Confirm " + selected}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={action.busy}
                  onClick={() => setSelected("")}
                >
                  Go back
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="muted">
          This order cannot be edited or deleted here. If payment has been
          started or fulfilment is underway, contact the support centre for
          help.
        </p>
      )}
      <ErrorText error={action.error} />
    </section>
  );
}
export function OrderPayment() {
  const { id } = useParams();
  return <OrderPaymentInner key={id} id={id} />;
}
function OrderPaymentInner({ id }) {
  const { authenticated } = useAuth(),
    state = useResource("/buyer/orders/" + encodeURIComponent(id)),
    action = useAction(),
    [payment, setPayment] = useState(null);
  const base = "/buyer/orders/" + encodeURIComponent(id) + "/payment";
  function call(suffix = "", method = "GET") {
    action.run(async () => {
      const d = await authenticated(base + suffix, {
        method,
        ...(method === "POST" ? { body: {} } : {}),
      });
      setPayment(d.payment);
      state.reload();
    });
  }
  const o = state.data?.order,
    paid =
      payment?.status === "paid" ||
      o?.payments?.some((p) => p.method === "paychangu" && p.status === "paid"),
    link = paymentLink(payment);
  return (
    <section className="section">
      <Link to="/account/orders">← My orders</Link>
      <h1>Order and payment</h1>
      <ErrorText error={action.error} />
      <Result state={state}>
        {o && (
          <div className="shopping-layout">
            <div className="shopping-list">
              <h2>Order {o.reference}</h2>
              <BuyerOrderManagement order={o} onChange={state.reload} />
              {o.groups?.map((g) => (
                <article className="shopping-summary" key={g.id}>
                  <h3>Seller order</h3>
                  <p>Fulfilment: {g.status}</p>
                  {g.items?.map((i) => (
                    <div className="summary-line" key={i.id}>
                      <span>
                        {i.product_name} × {i.quantity}
                      </span>
                      <strong>{money(i.line_total)}</strong>
                    </div>
                  ))}
                  <p>Group total: {money(g.total)}</p>
                  <GroupTracking group={g} order={o} onChange={state.reload} />
                </article>
              ))}
            </div>
            <aside className="shopping-summary">
              <h2>Payment</h2>
              {o.status === "cancelled" ? (
                <p className="notice">
                  Order cancelled. No payment is payable.
                </p>
              ) : (
                <>
                  <h3>{money(payment?.amount ?? o.active_total)}</h3>
                  <p role="status">
                    {paid
                      ? "Paid — verified by the marketplace"
                      : payment?.status || "Check current payment status"}
                  </p>
                  {payment?.mode === "test" && (
                    <p className="notice">Sandbox payment — no real money.</p>
                  )}
                  <button
                    className="secondary"
                    disabled={action.busy}
                    onClick={() => call()}
                  >
                    Refresh payment status
                  </button>
                  {!paid && (
                    <>
                      <button
                        className="primary"
                        disabled={action.busy}
                        onClick={() => call("/initiate", "POST")}
                      >
                        Prepare PayChangu checkout
                      </button>
                      {link && (
                        <a
                          className="primary"
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Open PayChangu checkout ↗
                        </a>
                      )}
                      <button
                        className="secondary"
                        disabled={action.busy}
                        onClick={() => call("/verify", "POST")}
                      >
                        Verify payment
                      </button>
                      <p className="muted small">
                        Complete payment in the new tab, then return here and
                        verify. Do not pay twice if confirmation is pending. The
                        payment page alone does not mark an order paid.
                      </p>
                    </>
                  )}
                </>
              )}
            </aside>
          </div>
        )}
      </Result>
    </section>
  );
}
