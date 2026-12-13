import { Recommendations } from "./Recommendations.jsx";
import { useBehaviourEvent } from "./useBehaviourEvent.js";
import { AdminPortal } from "./AdminPortal.jsx";
import { SellerPortal } from "./SellerPortal.jsx";
import {
  AccountOverview,
  Reviews,
  Notifications,
  Privacy,
  Addresses,
  Support,
  NewCase,
  CaseDetail,
  AccountLayout,
} from "./BuyerAccount.jsx";
import React, { useEffect, useState } from "react";
import {
  Link,
  NavLink,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
  useLocation,
} from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { request, roleHome, catalogueQuery, imagePath, money } from "./api.js";
import {
  BuyerOnly,
  ShoppingLinks,
  ProductDetail,
  Cart,
  Wishlist,
  Checkout,
  Orders,
  OrderPayment,
} from "./Shopping.jsx";
const BRAND = "Marketplace";
function useData(path) {
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setState({ loading: true, data: null, error: "" });
    request(path, { signal: c.signal })
      .then((data) => {
        if (!c.signal.aborted)
          setState({ loading: false, data, error: "", path });
      })
      .catch((e) => {
        if (!c.signal.aborted)
          setState({ loading: false, data: null, error: e.message });
      });
    return () => c.abort();
  }, [path, retry]);
  return { ...state, retry: () => setRetry((n) => n + 1) };
}
function Status({ state, children }) {
  if (state.loading)
    return (
      <div className="status" role="status">
        Loading…
      </div>
    );
  if (state.error)
    return (
      <div className="status" role="alert">
        <p>{state.error}</p>
        <button className="secondary" onClick={state.retry}>
          Try again
        </button>
      </div>
    );
  return children;
}
function Header() {
  const { user, notice, signOut } = useAuth();
  const [q, setQ] = useState(""),
    [busy, setBusy] = useState(false);
  const nav = useNavigate();
  return (
    <>
      <a
        href="#main"
        className="skip"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="header">
        <div className="shell top">
          <Link className="brand" to="/">
            <span className="mark" aria-hidden="true">
              M
            </span>
            {BRAND}
            <small> MALAWI</small>
          </Link>
          <form
            className="search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              nav("/shop?" + new URLSearchParams({ q: q.trim() }));
            }}
          >
            <input
              aria-label="Search products"
              placeholder="Search products"
              value={q}
              maxLength={150}
              onChange={(e) => setQ(e.target.value)}
            />
            <button aria-label="Search" type="submit">
              Search
            </button>
          </form>
          <div className="accountlinks">
            <ShoppingLinks />
            {user ? (
              <>
                <Link to={roleHome(user.roles)}>My account</Link>
                <button
                  className="textbutton"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await signOut();
                    setBusy(false);
                    nav("/");
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link to="/login" className="signin">
                Sign in
              </Link>
            )}
          </div>
        </div>
        <div className="shell nav">
          <NavLink to="/" end>
            Home
          </NavLink>
          <NavLink to="/shop">Shop</NavLink>
          {!user && <NavLink to="/register/seller">Become a seller</NavLink>}
          {user?.roles.includes("buyer") && (
            <NavLink to="/account">Buyer account</NavLink>
          )}
          {user?.roles.includes("seller") && (
            <NavLink to="/seller">Seller portal</NavLink>
          )}
          {user?.roles.includes("admin") && (
            <NavLink to="/admin">Admin portal</NavLink>
          )}
        </div>
      </header>
      {notice && (
        <div className="shell notice" role="status">
          {notice}
        </div>
      )}
    </>
  );
}
function ProductImage({ p, image }) {
  const [failed, setFailed] = useState(false);
  const id = image || p.image_id;
  return (
    <div className="product-image">
      {id && !failed ? (
        <img
          loading="lazy"
          decoding="async"
          src={imagePath(p.id, id)}
          alt={p.name}
          onError={() => setFailed(true)}
        />
      ) : (
        <span aria-label="No product image available">No image available</span>
      )}
    </div>
  );
}
function ProductGrid({ items }) {
  return items.length ? (
    <div className="products">
      {items.map((p) => (
        <Link key={p.id} className="product" to={`/product/${p.id}`}>
          <ProductImage p={p} />
          <div className="product-copy">
            <span className="muted small">{p.business_name}</span>
            <h3>{p.name}</h3>
            <strong>{money(p.min_price)}</strong>
            <span className="muted small">
              {Number(p.available_stock) > 0 ? "In stock" : "Out of stock"}
            </span>
          </div>
        </Link>
      ))}
    </div>
  ) : (
    <div className="status">
      <h3>No products found</h3>
      <p>
        Try a different search or check back when sellers publish more products.
      </p>
    </div>
  );
}
function Home() {
  const products = useData(catalogueQuery()),
    cats = useData("/categories");
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">THE LOCAL MARKETPLACE</p>
          <h1>
            Discover more.
            <br />
            Shop closer to home.
          </h1>
          <p>
            Explore products from independent sellers across Malawi, all in one
            place.
          </p>
          <Link className="primary" to="/shop">
            Explore marketplace <span aria-hidden="true">→</span>
          </Link>
        </div>
        <div className="hero-art" aria-hidden="true">
          <svg viewBox="0 0 300 220" fill="none">
            <rect
              x="62"
              y="38"
              width="176"
              height="150"
              rx="14"
              fill="#dce8f1"
            />
            <path
              d="M62 82h176M112 38v150M188 38v150"
              stroke="#8aa7c0"
              strokeWidth="2"
            />
            <path d="M93 128h114l-10 68h-94z" fill="#14243b" />
            <path
              d="M128 130v-16a22 22 0 0144 0v16"
              stroke="#14243b"
              strokeWidth="8"
              strokeLinecap="round"
            />
            <path
              d="M130 158l13 12 27-29"
              stroke="#fff"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </section>
      <section className="section">
        <div className="sectiontitle">
          <div>
            <p className="eyebrow">FIND YOUR INTEREST</p>
            <h2>Browse categories</h2>
          </div>
        </div>
        <Status state={cats}>
          {cats.data?.items?.length ? (
            <div className="categories">
              {cats.data.items.map((c) => (
                <Link
                  to={"/shop?" + new URLSearchParams({ categoryId: c.id })}
                  key={c.id}
                >
                  {c.name} <span aria-hidden="true">↗</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="muted">No categories available yet.</p>
          )}
        </Status>
      </section>
      <Recommendations />
      <section className="section">
        <div className="sectiontitle">
          <h2>Recently listed</h2>
          <Link to="/shop">View all products →</Link>
        </div>
        <Status state={products}>
          <ProductGrid items={products.data?.items || []} />
        </Status>
      </section>
    </>
  );
}
function Shop() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "",
    categoryId = params.get("categoryId") || "",
    sort = params.get("sort") || "newest",
    offset = Math.max(0, Math.min(100000, Number(params.get("offset")) || 0)),
    available = params.get("available") === "true";
  const path = catalogueQuery({ q, categoryId, sort, offset, available });
  const cats = useData("/categories"),
    data = useData(path);
  // Only record successful category-scoped browsing; never send search text.
  useBehaviourEvent(
    "search",
    categoryId,
    !data.loading &&
      !data.error &&
      data.path === path &&
      !cats.loading &&
      !cats.error &&
      cats.data?.items?.some((c) => c.id === categoryId),
  );
  const update = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) =>
      v ? next.set(k, String(v)) : next.delete(k),
    );
    if (!("offset" in patch)) next.delete("offset");
    setParams(next);
  };
  return (
    <section className="section">
      <div className="sectiontitle">
        <div>
          <p className="eyebrow">MARKETPLACE</p>
          <h1>{q ? `Results for “${q}”` : "Shop all products"}</h1>
        </div>
      </div>
      <div className="filters">
        <label>
          Category
          <select
            value={categoryId}
            onChange={(e) => update({ categoryId: e.target.value })}
          >
            <option value="">All categories</option>
            {cats.data?.items?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort by
          <select
            value={sort}
            onChange={(e) => update({ sort: e.target.value })}
          >
            <option value="newest">Newest</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
            <option value="relevance">Relevance</option>
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={available}
            onChange={(e) =>
              update({ available: e.target.checked ? "true" : "" })
            }
          />{" "}
          In stock only
        </label>
        <button className="secondary" onClick={() => setParams({})}>
          Clear filters
        </button>
      </div>
      {cats.error && (
        <p role="status" className="muted">
          Categories unavailable. Product search is still available.
        </p>
      )}
      <Status state={data}>
        <ProductGrid items={data.data?.items || []} />
        <div className="pagination">
          <button
            className="secondary"
            disabled={!offset}
            onClick={() => update({ offset: Math.max(0, offset - 20) })}
          >
            Previous
          </button>
          <span>Page {Math.floor(offset / 20) + 1}</span>
          <button
            className="secondary"
            disabled={!data.data?.hasMore}
            onClick={() => update({ offset: offset + 20 })}
          >
            Next
          </button>
        </div>
      </Status>
    </section>
  );
}
function AuthPage({ kind = "login", seller = false }) {
  const { user, signIn } = useAuth(),
    nav = useNavigate(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const register = kind === "register";
  if (user) return <Navigate to={roleHome(user.roles)} replace />;
  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body = { email: f.get("email").trim(), password: f.get("password") };
    if (register) {
      body.fullName = f.get("fullName").trim();
      if (f.get("phone")?.trim()) body.phone = f.get("phone").trim();
      if (body.password !== f.get("confirm")) {
        setError("Passwords do not match.");
        setBusy(false);
        return;
      }
      if (seller) {
        body.businessName = f.get("businessName").trim();
        body.district = f.get("district").trim();
      }
    }
    try {
      const u = await signIn(
        register
          ? `/auth/register/${seller ? "seller" : "buyer"}`
          : "/auth/login",
        body,
      );
      nav(roleHome(u.roles), { replace: true });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="auth-layout">
      <aside className="auth-aside">
        <p className="eyebrow">MARKETPLACE MALAWI</p>
        <h1>
          {seller
            ? "Grow your business."
            : "Your marketplace, wherever you are."}
        </h1>
        <p>
          {seller
            ? "Create a seller account and submit your business for approval."
            : "Discover products, connect with independent sellers and shop with confidence."}
        </p>
      </aside>
      <div className="auth-panel">
        <h1>
          {register
            ? seller
              ? "Create seller account"
              : "Create buyer account"
            : "Welcome back"}
        </h1>
        <p className="muted">
          {register
            ? "Enter your details to get started."
            : "Sign in to your marketplace account."}
        </p>
        <form onSubmit={submit} className="auth-form">
          {register && (
            <>
              <label>
                Full name
                <input
                  name="fullName"
                  autoComplete="name"
                  required
                  maxLength={150}
                />
              </label>
              <label>
                Phone (optional)
                <input name="phone" autoComplete="tel" maxLength={32} />
              </label>
            </>
          )}
          {seller && (
            <>
              <label>
                Business name
                <input name="businessName" required maxLength={160} />
              </label>
              <label>
                District
                <input name="district" required maxLength={100} />
              </label>
            </>
          )}
          <label>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
            />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={register ? "new-password" : "current-password"}
              minLength={register ? 12 : 1}
              maxLength={256}
              required
            />
          </label>
          {register && (
            <>
              <small className="muted">Use at least 12 characters.</small>
              <label>
                Confirm password
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={256}
                  required
                />
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Please wait…" : register ? "Create account" : "Sign in"}
          </button>
        </form>
        {register ? (
          <p>
            Already registered? <Link to="/login">Sign in</Link>
          </p>
        ) : (
          <p>
            New here? <Link to="/register/buyer">Create an account</Link>
          </p>
        )}
        {!seller && (
          <p>
            <Link to="/register/seller">Register as a seller</Link>
          </p>
        )}
      </div>
    </section>
  );
}
function Portal({ role }) {
  const { user, authenticated } = useAuth();
  const [profile, setProfile] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  if (!user) return <Navigate to="/login" replace />;
  if (!user.roles.includes(role))
    return <Navigate to={roleHome(user.roles)} replace />;
  const u = profile?.id === user.id ? profile : user;
  return (
    <section className="section">
      <p className="eyebrow">
        {role === "admin"
          ? "ADMINISTRATION"
          : role === "seller"
            ? "SELLER WORKSPACE"
            : "BUYER ACCOUNT"}
      </p>
      <h1>Welcome, {u.full_name}</h1>
      <div className="profile">
        <h2>Account overview</h2>
        <dl>
          <dt>Email</dt>
          <dd>{u.email}</dd>
          <dt>Account status</dt>
          <dd>{u.status}</dd>
          <dt>Role</dt>
          <dd>{role}</dd>
          {role === "seller" && (
            <>
              <dt>Seller approval</dt>
              <dd>{u.seller_status || "Unknown"}</dd>
            </>
          )}
        </dl>
        <button
          className="secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              const d = await authenticated("/auth/me");
              setProfile(d.user);
            } catch (e) {
              setError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Refreshing…" : "Refresh account details"}
        </button>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
      <p className="notice">
        {role === "admin"
          ? "Moderation, reports and support dashboards"
          : role === "seller"
            ? "Product, inventory, fulfilment and reporting controls"
            : "Order tracking, reviews and preference controls"}{" "}
        will be introduced in subsequent frontend modules.
      </p>
      {role === "buyer" && (
        <div className="shopping-actions">
          <Link className="secondary" to="/cart">
            Shopping cart
          </Link>
          <Link className="secondary" to="/wishlist">
            Wishlist
          </Link>
          <Link className="secondary" to="/account/orders">
            My orders
          </Link>
        </div>
      )}
      <Link className="primary" to="/shop">
        Browse marketplace
      </Link>
    </section>
  );
}
export function App() {
  const loc = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  return (
    <>
      <Header />
      <main className="shell main" id="main" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/product/:id" element={<ProductDetail />} />
          <Route
            path="/cart"
            element={
              <BuyerOnly>
                <Cart />
              </BuyerOnly>
            }
          />
          <Route
            path="/wishlist"
            element={
              <BuyerOnly>
                <Wishlist />
              </BuyerOnly>
            }
          />
          <Route
            path="/checkout"
            element={
              <BuyerOnly>
                <Checkout />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/orders"
            element={
              <BuyerOnly>
                <AccountLayout>
                  <Orders />
                </AccountLayout>
              </BuyerOnly>
            }
          />
          <Route
            path="/account/orders/:id"
            element={
              <BuyerOnly>
                <AccountLayout>
                  <OrderPayment />
                </AccountLayout>
              </BuyerOnly>
            }
          />
          <Route path="/login" element={<AuthPage key="login" />} />
          <Route
            path="/register/buyer"
            element={<AuthPage key="buyer" kind="register" />}
          />
          <Route
            path="/register/seller"
            element={<AuthPage key="seller" kind="register" seller />}
          />
          <Route
            path="/account"
            element={
              <BuyerOnly>
                <AccountOverview />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/reviews"
            element={
              <BuyerOnly>
                <Reviews />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/notifications"
            element={
              <BuyerOnly>
                <Notifications />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/privacy"
            element={
              <BuyerOnly>
                <Privacy />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/addresses"
            element={
              <BuyerOnly>
                <Addresses />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/support"
            element={
              <BuyerOnly>
                <Support />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/support/new"
            element={
              <BuyerOnly>
                <NewCase />
              </BuyerOnly>
            }
          />
          <Route
            path="/account/support/:id"
            element={
              <BuyerOnly>
                <CaseDetail />
              </BuyerOnly>
            }
          />
          <Route path="/seller/*" element={<SellerPortal />} />
          <Route path="/admin/*" element={<AdminPortal />} />
          <Route
            path="*"
            element={
              <section className="section">
                <h1>Page not found</h1>
                <Link to="/">Return home</Link>
              </section>
            }
          />
        </Routes>
      </main>
      <footer className="footer">
        <div className="shell">
          <strong>Marketplace Malawi</strong>
          <span>Independent sellers. One marketplace.</span>
          <Link to="/shop">Explore products</Link>
        </div>
      </footer>
    </>
  );
}
