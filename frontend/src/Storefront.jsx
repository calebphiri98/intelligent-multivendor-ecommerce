import React, { useEffect, useState } from "react";
import {
  Link,
  NavLink,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { request, roleHome, imagePath, money, catalogueQuery } from "./api.js";
import { ShoppingLinks } from "./Shopping.jsx";
import { Recommendations } from "./Recommendations.jsx";
import { useBehaviourEvent } from "./useBehaviourEvent.js";
import {
  SHOP_PAGE_SIZE,
  OVERVIEW_PATH,
  shopFilters,
  shopPath,
  updateShopParams,
  priceRange,
  categoryTiles,
  heroProducts,
} from "./storefront.js";
import "./storefront.css";

export const BRAND = "OmniShop AI";
function Icon({ name, size = 20 }) {
  const paths = {
    search: (
      <>
        <circle cx="11" cy="11" r="6.5" />
        <path d="m16 16 4 4" />
      </>
    ),
    arrow: (
      <>
        <path d="M4 12h15m-6-6 6 6-6 6" />
      </>
    ),
    user: (
      <>
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5 21v-2a7 7 0 0 1 14 0v2" />
      </>
    ),
    image: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="9" cy="9" r="2" />
        <path d="m3 18 5-5 4 4 4-5 5 6" />
      </>
    ),
    filter: (
      <>
        <path d="M4 7h16M4 17h16" />
        <circle cx="9" cy="7" r="2" fill="currentColor" />
        <circle cx="15" cy="17" r="2" fill="currentColor" />
      </>
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    spark: (
      <path d="M12 2c0 6-4 10-10 10 6 0 10 4 10 10 0-6 4-10 10-10-6 0-10-4-10-10Z" />
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
function useData(path) {
  const [state, setState] = useState({
    loading: true,
    data: null,
    error: "",
    path: null,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setState({ loading: true, data: null, error: "", path });
    request(path, { signal: c.signal })
      .then((data) => {
        if (!c.signal.aborted)
          setState({ loading: false, data, error: "", path });
      })
      .catch((e) => {
        if (!c.signal.aborted)
          setState({ loading: false, data: null, error: e.message, path });
      });
    return () => c.abort();
  }, [path, attempt]);
  // Never render results or emit a category event from the previous URL.
  return {
    ...(state.path === path
      ? state
      : { loading: true, data: null, error: "", path }),
    retry: () => setAttempt((n) => n + 1),
  };
}
function Status({ state, children }) {
  if (state.loading)
    return (
      <div className="omni-status" role="status">
        <span className="omni-loading-dot" />
        Loading products…
      </div>
    );
  if (state.error)
    return (
      <div className="omni-status" role="alert">
        <p>{state.error}</p>
        <button className="secondary" onClick={state.retry}>
          Try again
        </button>
      </div>
    );
  return children;
}
export function Header() {
  const { user, notice, signOut, restoring } = useAuth();
  const nav = useNavigate(),
    loc = useLocation();
  const [q, setQ] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setQ(
      loc.pathname === "/shop"
        ? new URLSearchParams(loc.search).get("q") || ""
        : "",
    );
  }, [loc.pathname, loc.search]);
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
      <header className={"header omni-header" + (user ? " has-user" : "")}>
        <div className="shell omni-header-inner">
          <Link className="omni-brand" to="/" aria-label="OmniShop AI home">
            OmniShop<span>AI</span>
          </Link>
          <nav className="omni-nav" aria-label="Main navigation">
            <NavLink to="/" end>
              Home
            </NavLink>
            <NavLink to="/shop">Shop</NavLink>
            {!restoring && !user && (
              <NavLink to="/register/seller">Become a seller</NavLink>
            )}
            {user?.roles.includes("buyer") && (
              <NavLink to="/account">Buyer account</NavLink>
            )}
            {user?.roles.includes("seller") && (
              <NavLink to="/seller">Seller portal</NavLink>
            )}
            {user?.roles.includes("admin") && (
              <NavLink to="/admin">Admin portal</NavLink>
            )}
          </nav>
          <form
            className="omni-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              const p = new URLSearchParams();
              if (q.trim()) p.set("q", q.trim());
              nav("/shop" + (p.size ? "?" + p : ""));
            }}
          >
            <button type="submit" aria-label="Search products">
              <Icon name="search" />
            </button>
            <input
              type="search"
              aria-label="Search products"
              placeholder="Search products"
              value={q}
              maxLength={150}
              onChange={(e) => setQ(e.target.value)}
            />
          </form>
          <div className="accountlinks omni-account">
            {!restoring && <ShoppingLinks />}
            {restoring ? (
              <span className="omni-restoring" role="status">
                Checking session…
              </span>
            ) : user ? (
              <>
                <Link className="omni-account-link" to={roleHome(user.roles)}>
                  <Icon name="user" />
                  My account
                </Link>
                <button
                  className="textbutton"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await signOut();
                      nav("/");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link className="omni-account-link" to="/login">
                <Icon name="user" />
                Sign in
              </Link>
            )}
          </div>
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
function Image({ p, eager = false }) {
  const [failed, setFailed] = useState(false);
  const src = p?.image_id ? imagePath(p.id, p.image_id) : "";
  return (
    <div className="product-image omni-photo">
      {src && !failed ? (
        <img
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          src={src}
          alt={p.name}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="omni-photo-empty">
          <Icon name="image" size={27} />
          <span>No image available</span>
        </div>
      )}
    </div>
  );
}
function ProductGrid({ items }) {
  return items.length ? (
    <div className="products omni-grid">
      {items.map((p) => (
        <Link key={p.id} className="product omni-card" to={`/product/${p.id}`}>
          <Image key={`${p.id}:${p.image_id || ""}`} p={p} />
          <div className="product-copy">
            <span className="muted small">{p.business_name}</span>
            <h3>{p.name}</h3>
            <strong>{money(p.min_price)}</strong>
            <span
              className={
                "omni-stock " +
                (Number(p.available_stock) > 0 ? "is-stock" : "")
              }
            >
              {Number(p.available_stock) > 0 ? "In stock" : "Out of stock"}
            </span>
          </div>
        </Link>
      ))}
    </div>
  ) : (
    <div className="omni-status">
      <h3>No products found</h3>
      <p>Try another search or adjust your filters.</p>
    </div>
  );
}
function Categories({ categories, products, selected = "", params }) {
  return (
    <div className="omni-category-grid">
      {categoryTiles(categories, products).map(
        ({ category: c, product: p }) => (
          <Link
            key={c.id}
            className={"omni-category" + (selected === c.id ? " selected" : "")}
            to={
              "/shop?" +
              (params
                ? updateShopParams(params, { categoryId: c.id })
                : new URLSearchParams({ categoryId: c.id }))
            }
            aria-current={selected === c.id ? "page" : undefined}
          >
            <Image key={p?.image_id || c.id} p={p} />
            <span>
              {c.name}
              <Icon name="arrow" size={16} />
            </span>
          </Link>
        ),
      )}
    </div>
  );
}
export function Home() {
  const cats = useData("/categories"),
    products = useData(catalogueQuery()),
    overview = useData(OVERVIEW_PATH);
  const highlights = heroProducts(overview.data?.items || []);
  return (
    <div className="omni-home">
      <section
        className={"omni-hero" + (!highlights.length ? " no-highlights" : "")}
      >
        <div className="omni-hero-copy">
          <span className="omni-kicker">
            <Icon name="spark" size={15} /> Shop smarter, shop local
          </span>
          <h1>
            Discover your
            <br />
            next favourite.
          </h1>
          <p>
            Explore a world of products from independent sellers across Malawi.
            Find what suits you, all in one place.
          </p>
          <Link className="omni-cta" to="/shop">
            Explore the collection <Icon name="arrow" />
          </Link>
        </div>
        {highlights.length > 0 && (
          <div className="omni-hero-photos">
            {highlights.map((p, i) => (
              <Link
                key={p.id}
                className={"omni-hero-photo hero-photo-" + i}
                to={`/product/${p.id}`}
              >
                <Image p={p} eager={i === 0} />
                <span>
                  {p.name}
                  <Icon name="arrow" size={16} />
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
      <section className="omni-section">
        <div className="omni-section-head">
          <div>
            <span className="omni-kicker">Discover collections</span>
            <h2>Shop by category</h2>
          </div>
          <Link className="omni-inline" to="/shop">
            All products <Icon name="arrow" size={17} />
          </Link>
        </div>
        <Status state={cats}>
          {cats.data?.items?.length ? (
            <Categories
              categories={cats.data.items}
              products={overview.data?.items || []}
            />
          ) : (
            <p className="muted">No categories available yet.</p>
          )}
        </Status>
      </section>
      <Recommendations />
      <section className="omni-section">
        <div className="omni-section-head">
          <div>
            <span className="omni-kicker">Fresh finds</span>
            <h2>Recently listed</h2>
          </div>
          <Link className="omni-inline" to="/shop">
            View all products <Icon name="arrow" size={17} />
          </Link>
        </div>
        <Status state={products}>
          <ProductGrid items={(products.data?.items || []).slice(0, 8)} />
        </Status>
      </section>
    </div>
  );
}
function PriceForm({ minPrice, maxPrice, update }) {
  const [min, setMin] = useState(minPrice),
    [max, setMax] = useState(maxPrice),
    [error, setError] = useState("");
  return (
    <form
      className="omni-price-form"
      onSubmit={(e) => {
        e.preventDefault();
        const result = priceRange(min, max);
        setError(result.error);
        if (!result.error)
          update({ minPrice: result.minPrice, maxPrice: result.maxPrice });
      }}
    >
      <div className="omni-price-inputs">
        <label>
          Min (MK)
          <input
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            placeholder="Any"
            maxLength={15}
          />
        </label>
        <label>
          Max (MK)
          <input
            inputMode="decimal"
            value={max}
            onChange={(e) => setMax(e.target.value)}
            placeholder="Any"
            maxLength={15}
          />
        </label>
      </div>
      {error && (
        <p className="omni-field-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="secondary">
        Apply price
      </button>
    </form>
  );
}
export function Shop() {
  const [params, setParams] = useSearchParams(),
    [filterOpen, setFilterOpen] = useState(false);
  const f = shopFilters(params),
    path = shopPath(f),
    cats = useData("/categories"),
    overview = useData(OVERVIEW_PATH),
    data = useData(path);
  const categories = cats.data?.items || [];
  const update = (patch) => setParams(updateShopParams(params, patch));
  // Keep existing consent-aware category tracking. Never send search text.
  useBehaviourEvent(
    "search",
    f.categoryId,
    !data.loading &&
      !data.error &&
      data.path === path &&
      !cats.loading &&
      !cats.error &&
      categories.some((c) => c.id === f.categoryId),
  );
  const categoryName = categories.find((c) => c.id === f.categoryId)?.name;
  const chips = [
    f.q && { label: `Search: ${f.q}`, patch: { q: "" } },
    f.categoryId && {
      label: categoryName || "Category",
      patch: { categoryId: "" },
    },
    f.available && { label: "In stock", patch: { available: "" } },
    (f.minPrice || f.maxPrice || f.rangeError) && {
      label: f.rangeError
        ? "Invalid price filter"
        : [
            f.minPrice && `From ${money(f.minPrice)}`,
            f.maxPrice && `To ${money(f.maxPrice)}`,
          ]
            .filter(Boolean)
            .join(" · "),
      patch: { minPrice: "", maxPrice: "" },
    },
  ].filter(Boolean);
  return (
    <section className="omni-shop">
      <div className="omni-breadcrumb">
        <Link to="/">Home</Link>
        <span>/</span>
        <span>Shop</span>
        {categoryName && (
          <>
            <span>/</span>
            <span>{categoryName}</span>
          </>
        )}
      </div>
      <h1>{f.q ? `Results for “${f.q}”` : categoryName || "All products"}</h1>
      <p className="omni-shop-intro">
        Find something for every day, every style and every need.
      </p>
      {!cats.loading && !cats.error && categories.length > 0 && (
        <Categories
          categories={categories}
          products={overview.data?.items || []}
          selected={f.categoryId}
          params={params}
        />
      )}
      <div className="omni-shop-toolbar">
        <p aria-live="polite">
          {data.loading
            ? "Loading results…"
            : data.error
              ? "Results unavailable"
              : `${data.data?.items?.length || 0} products on this page`}
        </p>
        <div>
          <button
            className="secondary omni-mobile-filter"
            type="button"
            aria-expanded={filterOpen}
            aria-controls="omni-filter-panel"
            onClick={() => setFilterOpen((v) => !v)}
          >
            <Icon name="filter" size={17} />
            {filterOpen ? "Hide filters" : "Show filters"}
          </button>
          <label>
            Sort by{" "}
            <select
              value={f.sort}
              onChange={(e) => update({ sort: e.target.value })}
            >
              <option value="newest">Newest</option>
              <option value="price_asc">Price: low to high</option>
              <option value="price_desc">Price: high to low</option>
              <option value="relevance">Relevance</option>
            </select>
          </label>
        </div>
      </div>
      <div className="omni-shop-layout">
        <aside
          id="omni-filter-panel"
          className={"omni-filter-panel" + (filterOpen ? " is-open" : "")}
          aria-label="Product filters"
        >
          <div className="omni-filter-title">
            <h2>Filters</h2>
            <button
              className="textbutton"
              type="button"
              onClick={() => setParams({})}
            >
              Clear all
            </button>
          </div>
          <fieldset>
            <legend>Availability</legend>
            <label className="omni-filter-option">
              <input
                type="checkbox"
                checked={f.available}
                onChange={(e) =>
                  update({ available: e.target.checked ? "true" : "" })
                }
              />
              In stock only
            </label>
          </fieldset>
          <fieldset>
            <legend>Category</legend>
            <label className="omni-filter-option">
              <input
                type="radio"
                name="category"
                checked={!f.categoryId}
                onChange={() => update({ categoryId: "" })}
              />
              All categories
            </label>
            {categories.map((c) => (
              <label key={c.id} className="omni-filter-option">
                <input
                  type="radio"
                  name="category"
                  checked={f.categoryId === c.id}
                  onChange={() => update({ categoryId: c.id })}
                />
                {c.name}
              </label>
            ))}
            {cats.error && (
              <p className="muted small" role="status">
                Categories unavailable. Search remains available.
              </p>
            )}
          </fieldset>
          <fieldset>
            <legend>Price range</legend>
            <PriceForm
              key={`${f.minPrice}:${f.maxPrice}:${f.rangeError}`}
              minPrice={f.minPrice}
              maxPrice={f.maxPrice}
              update={update}
            />
          </fieldset>
        </aside>
        <div className="omni-results">
          {chips.length > 0 && (
            <div className="omni-chips">
              {chips.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => update(c.patch)}
                >
                  {c.label}
                  <Icon name="close" size={13} />
                </button>
              ))}
              <button
                type="button"
                className="omni-clear"
                onClick={() => setParams({})}
              >
                Clear all
              </button>
            </div>
          )}
          {f.rangeError && (
            <p className="omni-field-error" role="status">
              Invalid price range in the URL. Showing results without that price
              filter.
            </p>
          )}
          <Status state={data}>
            <ProductGrid items={data.data?.items || []} />
            <div className="pagination omni-pagination">
              <button
                className="secondary"
                disabled={!f.offset}
                onClick={() =>
                  update({ offset: Math.max(0, f.offset - SHOP_PAGE_SIZE) })
                }
              >
                Previous
              </button>
              <span>Page {Math.floor(f.offset / SHOP_PAGE_SIZE) + 1}</span>
              <button
                className="secondary"
                disabled={!data.data?.hasMore || f.offset >= 100000}
                onClick={() => update({ offset: f.offset + SHOP_PAGE_SIZE })}
              >
                Next
              </button>
            </div>
          </Status>
        </div>
      </div>
    </section>
  );
}
