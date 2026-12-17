import { publicDuringRestore } from "./discovery.js";
import { RecoveryPage } from "./RecoveryPage.jsx";
import { AccountSecurity } from "./AccountSecurity.jsx";
import { BRAND, Header, Home, Shop } from "./Storefront.jsx";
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
import React, { lazy, Suspense, useEffect, useState } from "react";
import {
  Link,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { roleHome } from "./api.js";
import {
  BuyerOnly,
  ProductDetail,
  Cart,
  Wishlist,
  Checkout,
  Orders,
  OrderPayment,
} from "./Shopping.jsx";
const AdminPortal = lazy(() =>
  import("./AdminPortal.jsx").then((m) => ({ default: m.AdminPortal })),
);
const SellerPortal = lazy(() =>
  import("./SellerPortal.jsx").then((m) => ({ default: m.SellerPortal })),
);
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
    <section
      className={`auth-layout ${register ? "auth-register" : "auth-login"}`}
    >
      <div className="auth-panel">
        <Link to="/" className="omni-brand auth-brand">
          OmniShop<span>AI</span>
        </Link>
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
          {!register && (
            <Link className="recovery-link" to="/forgot-password">
              Forgot password?
            </Link>
          )}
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
  const { restoring } = useAuth();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  if (restoring && !publicDuringRestore(loc.pathname))
    return (
      <main className="shell main" role="status">
        Restoring your marketplace session…
      </main>
    );
  return (
    <>
      <Header />
      <main
        className={`shell main ${loc.pathname === "/" || loc.pathname === "/shop" ? "" : "omni-inner-page"}`}
        id="main"
        tabIndex={-1}
      >
        <Suspense
          fallback={
            <p className="status" role="status">
              Loading workspace…
            </p>
          }
        >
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
              path="/forgot-password"
              element={<RecoveryPage key="forgot" />}
            />
            <Route
              path="/reset-password"
              element={<RecoveryPage key="reset" reset />}
            />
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
            <Route
              path="/account/security"
              element={
                <BuyerOnly>
                  <AccountLayout>
                    <AccountSecurity />
                  </AccountLayout>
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
        </Suspense>
      </main>
      <footer className="footer omni-footer">
        <div className="shell">
          <strong>{BRAND}</strong>
          <span>Shop smarter. Support local sellers.</span>
          <Link to="/shop">Explore products</Link>
        </div>
      </footer>
    </>
  );
}
