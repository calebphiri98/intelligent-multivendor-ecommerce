import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { request, imagePath, money } from "./api.js";
import { recordFeedback } from "./recommendation-feedback.js";
function Card({ p, feedback }) {
  const [failed, setFailed] = useState(false);
  const ref = useRef(null),
    latest = useRef(feedback);
  latest.current = feedback;
  const runId = feedback?.runId;
  useEffect(() => {
    if (!runId || !ref.current || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.5)
        ) {
          observer.disconnect();
          if (latest.current?.runId === runId)
            latest.current.send(p.id, "recommendation_impression");
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [runId, p.id]);
  return (
    <Link
      ref={ref}
      onClick={() => latest.current?.send(p.id, "recommendation_click")}
      className="product"
      to={`/product/${p.id}`}
    >
      <div className="product-image">
        {p.image_id && !failed ? (
          <img
            loading="lazy"
            decoding="async"
            alt={p.name}
            src={imagePath(p.id, p.image_id)}
            onError={() => setFailed(true)}
          />
        ) : (
          <span>No image available</span>
        )}
      </div>
      <div className="product-copy">
        <span className="muted small">{p.business_name}</span>
        <h3>{p.name}</h3>
        <strong>{money(p.min_price)}</strong>
        <span className="muted small">In stock</span>
      </div>
    </Link>
  );
}
export function Recommendations({ productId }) {
  const { user, authenticated } = useAuth();
  const buyerId = user?.roles?.includes("buyer") ? user.id : null;
  const scope = productId
    ? `product:${productId}`
    : buyerId
      ? `buyer:${buyerId}`
      : null;
  const authRef = useRef(authenticated);
  authRef.current = authenticated;
  const [state, setState] = useState(null);
  const sent = useRef(new Set());
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    setState(null);
    sent.current = new Set();
    const task = productId
      ? request(`/products/${encodeURIComponent(productId)}/similar`, {
          signal: controller.signal,
        })
      : authRef.current("/buyer/recommendations", {
          signal: controller.signal,
          expectedUserId: buyerId,
        });
    task
      .then((data) => {
        if (!controller.signal.aborted) setState({ scope, data });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [scope, productId, buyerId]);
  // Scope check prevents rendering old buyer or product data during navigation.
  if (
    !scope ||
    state?.scope !== scope ||
    !Array.isArray(state.data?.items) ||
    !state.data.items.length
  )
    return null;
  const { method, items, runId } = state.data;
  const feedback =
    !productId &&
    buyerId &&
    runId &&
    ["content", "hybrid", "collaborative"].includes(method)
      ? {
          runId,
          send: (product, event) =>
            recordFeedback({
              user,
              runId,
              productId: product,
              event,
              authenticated: authRef.current,
              sent: sent.current,
            }),
        }
      : null;
  const popular = !productId && method === "popularity";
  // Home already has a recent-products section, so do not duplicate fallback items.
  if (method === "recent") return null;
  return (
    <section
      className="section omni-recommendations"
      aria-label={
        productId
          ? "Similar products"
          : popular
            ? "Popular right now"
            : "Recommended for you"
      }
    >
      <div className="sectiontitle">
        <div>
          <h2>
            {productId
              ? "Similar products"
              : popular
                ? "Popular right now"
                : "Recommended for you"}
          </h2>
          <p className="muted small">
            {productId
              ? "Related products from our marketplace."
              : popular
                ? "Viewed by several shoppers in the last 30 days."
                : "Based on your enabled shopping preferences."}
          </p>
        </div>
      </div>
      <div className="products">
        {items.map((p) => (
          <Card key={`${p.id}:${p.image_id ?? ""}`} p={p} feedback={feedback} />
        ))}
      </div>
    </section>
  );
}
