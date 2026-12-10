# Buyer shopping and consent (migration 007)

Prerequisites: applied migrations 001–006, all previous modules verified. No new dependencies. Run 007 in Neon as schema owner; runtime role receives EXECUTE on controlled functions only. Keep the backend credentials and Firebase configuration unchanged. The API trusts its authenticated actor; the runtime database credential must remain private because it can invoke actor-parameter functions.

All endpoints are under `/api/v1/buyer`, require a buyer access token, and return `Cache-Control: no-store`.

| Method | Path | Input / result |
|---|---|---|
| GET | `/cart` | Current cart, live prices and availability |
| PUT | `/cart/items/:skuId` | `{ "quantity": 2 }` (absolute quantity, 1–10000) |
| DELETE | `/cart/items/:skuId` | Remove line (idempotent) |
| GET | `/wishlist` | Saved products, current visibility and stock |
| PUT | `/wishlist/items/:productId` | Save product (idempotent; no body) |
| DELETE | `/wishlist/items/:productId` | Remove saved product |
| GET | `/privacy` | Personalization preference and own recorded interaction count |
| PUT | `/privacy` | `{ "personalizationEnabled": true }` or false |

Cart and wishlist each allow up to 100 distinct items. Cart quantities do not reserve or deduct inventory; checkout must revalidate availability and prices transactionally. Prices use decimal strings from PostgreSQL and MWK; availableSubtotal excludes unavailable and insufficient-stock lines. It is not a payable checkout total (delivery excluded). Hidden items keep their identifiers so they can be removed, but public fields become null. Wishlist can retain published out-of-stock items. A cart can hold SKUs from different sellers. PUT replaces quantity rather than adding a delta, so a retry does not duplicate additions. Concurrent updates to the same line use last accepted absolute quantity (not optimistic version checking). 

Personalization is disabled by default. Actual cart increases/decreases/removals and wishlist additions/removals produce optional events after opt-in; unchanged PUT/DELETE do not. The existing consent trigger guards inserts and the existing opt-out trigger purges events and recommendation runs without deleting shopping data. No raw search text, product views or recommendation impressions are collected here. Checkout purchase events will be wired later. The current event schema captures product-level actions, not quantity deltas. No model is trained here.

Test: `npm.cmd test`; after starting the backend (and local storage if used), provide `MARKETPLACE_SMOKE_ADMIN_EMAIL` and `MARKETPLACE_SMOKE_ADMIN_PASSWORD` through temporary process environment variables and run `node scripts/smoke-shopping.js`. The development smoke test creates two buyers, two sellers and two products, tests privacy withdrawal, stock/visibility changes and cleans carts/wishlists; it archives products, deactivates category and suspends sellers on success. On failure inspect synthetic records by the shopping-* email prefix. Do not run against production. Existing demo accounts are not modified.
