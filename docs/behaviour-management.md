# Behavioural data collection (Module 11)

Apply migration 015 after migration 014 in the development database. No new packages.

## Client contract
`POST /api/v1/buyer/interactions`, authenticated buyer only, JSON. The client creates a UUID per logical event and reuses it on retry. Supported bodies:

- `{ "event":"view", "eventId":"UUID", "productId":"UUID" }`
- `{ "event":"search", "eventId":"UUID", "categoryId":"UUID" }`
- `{ "event":"recommendation_impression", "eventId":"UUID", "productId":"UUID", "runId":"UUID" }`
- `{ "event":"recommendation_click", "eventId":"UUID", "productId":"UUID", "runId":"UUID" }`

Return 200 with `{ "recorded":true }` or `{ "recorded":false,"reason":"consent_disabled" }` / `duplicate`. Return 429 for rate limiting (120 client events/minute or 2,000/day, across modes for each buyer); retry no sooner than Retry-After, and stop repeatedly retrying daily limits. Same request ID with different payload in the same mode returns 409. No request-provided actor, mode, timestamp, purchase, rating, free-text search, or arbitrary metadata. Search categories are validated; product categories are derived from public catalogue. Record impressions only once a recommendation is actually visible; clicks only on explicit interaction. Recommendation feedback requires an existing buyer-owned mode-labelled run less than seven days old containing the product. The recommender is not implemented by this module.

## Privacy and environment
Existing `/buyer/privacy` controls opt-in (default false); no events are stored while opted out. Opt-out removes optional interaction rows, runs/items and rating signals; operational order and review rows are retained. No retroactive rating backfill. Published review ratings are recorded only with consent, delivered verified purchase and unambiguous payment mode. Edits to pending or hidden reviews remove the previous optional signal. Future training should also recheck purchase eligibility and catalogue visibility, and exclude refunded or invalid purchases. No review text copied into the optional rating table. Only category-filtered searches are collected (no raw free text, IP addresses or device fingerprints). Search without a category is not tracked.

New client interactions have server-selected `event_mode` (development test, production live). New purchase events written by the existing verified live payment path are labelled live. Historical events and cart/wishlist events remain NULL/unscoped: **do not include NULL events in production training** until cart/wishlist tracking receives a trusted environment label. Existing recommendation runs are unscoped; the future engine must explicitly set mode and filter all reads. No fake purchase events or rating writes from the client. Test and live accounts/catalogue remain shared in the current schema, so a separate development database is still needed for production isolation. The original privacy interactionCount counts interaction rows, not rating signals. Behavioural events are client-reported and bounded, not independently proven views; use them as noisy signals. No model training, raw event export or frontend wiring is included. Retention and per-event abuse controls may be extended before production.

## Tests
Run `npm run db:check`, `npm test`, then execute `db/tests/015_behaviour_rollback.sql` as the development schema owner. Requires the existing delivered sandbox order and a publicly visible development product. Uses the synthetic buyer and another synthetic buyer, makes no payment, ends with ROLLBACK. The original paid order and operational review records are not deleted by consent changes. Only run on the development database.
