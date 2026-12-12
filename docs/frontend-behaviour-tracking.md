# AI integration 01 — consent-aware frontend behavioural tracking

Source baseline: af571693948b984afa43ca17c292930072be708b. Retailrocket notebook: Hybrid V2, equal ALS/TF-IDF weights, exported and inference verified. The external factors are not deployed into the marketplace because the identifiers differ.

## Collection

- A successfully loaded product detail page records `view` with `productId`.
- Successfully loaded category-scoped catalogue browsing/search records `search` with `categoryId`, once per consecutive category visit. Unscoped searches, raw search text, sort and pagination changes are not separately tracked. This measures category interest, not search query intent.
- Each event has a cryptographically generated UUID. The hook keeps its visit state in memory, reuses its event ID across interrupted requests during the same visit and discards it when the target or buyer changes. No localStorage, cookies, third-party service or persistent event queue is used.
- Only signed-in buyers are eligible. Before submitting, the browser checks GET `/api/v1/buyer/privacy`; POST `/api/v1/buyer/interactions` enforces consent independently in the database. A failed privacy check fails closed. Requests are scoped to the expected authenticated buyer and abort when the route changes. Requests already accepted by the server cannot be recalled by browser cancellation; disabling consent purges optional history in the database.
- Optional requests are best-effort; errors and rate limits do not interrupt shopping or trigger automatic retry loops. Very brief visits, insecure browser origins without crypto.randomUUID, or failed requests can be missed. No event is sent if the target fails to load. A new visit after navigation can legitimately generate another event.
- Existing server-side cart, wishlist, purchase and rating capture is unchanged. Cart/wishlist events still have NULL mode in migration 015; do not treat them as live training data. Verified purchase signals are live-only. Recommendation impressions/clicks are deferred until genuine recommendation run IDs exist.

## Verification

1. Run `npm.cmd --prefix frontend test` and `npm.cmd --prefix frontend run build`.
2. Run the existing backend and frontend using the current local setup. Firebase is needed for image browsing, not for the interaction endpoint itself. No new migrations or dependencies.
3. Sign in with a disposable development buyer. Open My account > Privacy settings and enable personalisation if desired; note Recorded interactions. Open a published product and wait for loading, then check the count again. Expected +1 in the absence of other actions. Change variant/quantity without cart action; no new view. Browse a valid category; expected +1. Change sorting or pagination within that category; no additional category event. Use DevTools Network to verify `/buyer/privacy` followed by a POST to `/buyer/interactions` with `recorded: true`.
4. With a disposable development buyer only, disable personalisation (this intentionally deletes optional behavioural history). Open a published product and browse a category. Expect no interaction POST and count zero. Verify anonymous and seller browsing generates no tracking calls. Re-enable if desired.
5. Stop the backend briefly or simulate an interaction request failure in DevTools; the optional tracking failure must not replace normal shopping UI. Restore service afterwards.

No new training model or recommendation serving API is installed by this module. Next: read-only, mode-scoped extraction and model artifact lifecycle with consent revalidation. Live browser and Neon verification remain required.
