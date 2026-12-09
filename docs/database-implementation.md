# Intelligent Multi-Vendor E-Commerce System
## PostgreSQL implementation — migration 001

**Target:** Neon PostgreSQL 16+ | **Deadline:** 15 January 2027  
**Repository:** https://github.com/calebphiri98/intelligent-multivendor-ecommerce.git

This package implements a relational foundation based on the supplied README and the draft requirements FR-001–161, NFR-001–074 and BR-001–035. The latter document expands the README. This is a proposed physical implementation, not an approved or executed production database. No live accounts, credentials, payment connections, or AI model are installed. Use a fresh, dedicated development database. Do not run against ShoeStop or another project's database.

## Files and installation

Copy the `backend/db/` and `docs/database-implementation.md` files into the repository, without overwriting any existing migrations. If the repo already has a migration convention, reconcile naming before applying this first migration.

1. Open https://console.neon.tech and create or select a dedicated project, `intelligent-multivendor-ecommerce`. Select PostgreSQL 16 or newer if creating a new project. Create a development branch and an empty database, for example `marketplace_db`.
2. In SQL Editor, confirm the selected branch, database and privileged migration role. Open `backend/db/migrations/001_marketplace.sql` locally, copy the entire file and run it. The migration creates a dedicated `marketplace` schema and commits only as a transaction. It intentionally fails if that schema already exists; do not drop a schema to make it rerun.
3. Run `backend/db/tests/002_inspect.sql` to confirm the version, tables, constraints, payment methods and initial user count.
4. Run the entire `backend/db/tests/001_integrity.sql` on the development branch. It uses temporary fictional fixtures inside a transaction and rolls back all inserted rows; identity sequence gaps are normal after rollback. If a statement errors, execute `ROLLBACK;` if needed. Do not interpret the presence of the test file as evidence that it passed.
5. Record actual outputs before proceeding to backend implementation. Add independent concurrent-checkout tests, role/permission tests, backup/restore tests and performance benchmarks once the backend exists.

Alternative with Windows PowerShell and psql installed: from the repository root, set the direct Neon connection string in a local environment variable (do not put it in a tracked file or send it in chat). Use `psql -X --set=ON_ERROR_STOP=1 --dbname=$env:DATABASE_URL_DIRECT --file=backend/db/migrations/001_marketplace.sql` and then the same command with each test file. Use direct, not pooled, migration credentials. Remove the variable when finished. Neon console SQL Editor is sufficient for this stage.

## Design choices and boundaries

- Multi-role identity with buyer and seller subtypes. Initially one store per seller account. A buyer and seller may share an account only when both roles are granted. The backend must grant roles only through authorised registration/admin paths and ensure active accounts have a role.
- UUID identifiers for application records, bigint identity for append-only logs and order reference. Monetary values are fixed precision MWK; no floating point money. Timestamps are time-zone aware. Display Africa/Blantyre in the application.
- One primary category per product (with parent category hierarchy). Product and SKU attributes use JSONB only for variable catalogue metadata; core relationships are relational. One default SKU for products with no variation. The SKU is the source of price and stock. Sale price is optional; no scheduled promotions yet. Category activation currently applies to the assigned category, not automatically all descendants; category-tree changes should be serialized in the admin service.
- `orders` is the checkout header; `seller_orders` splits fulfilment by seller; `order_items` contains historical line snapshots. Composite FKs prevent assigning a product or SKU to another seller's order. A seller order has one address/contact snapshot and one fulfilment status. The initial checkout accepts one saved address and one delivery/collection choice for all groups. Collection still uses the saved contact/address in this baseline. Delivery fees are zero in the checkout routine; nonzero fee quoting needs the backend pricing policy before enabling it.
- No independent stock table duplicating SKU quantity, no separate buyer preference table duplicating interactions, no stored dashboard totals. Views derive totals, popularity, reviews and seller activity. Inventory, state history and audit logs are append-only. The database uses normal relational keys and avoids unnecessary lookup tables for fixed small status sets.
- Demo payments are enabled by default; COD and actual payment providers are disabled. Only the demo payment confirmation function exists. Cancellation applies to whole seller groups before processing and before payment, restores stock once and replaces the pending payment amount for the remaining groups. Paid cancellation/refund handling, COD collection and external payment callbacks require additional backend/database logic. Refund records exist but refund caps, authorisation and processor reconciliation must be implemented before enabling refunds. Commissions and payouts are deliberately deferred until a financial policy exists.
- Tracking is opt-in, and opting out clears optional events and cached runs, without deleting orders. The backend must validate event authenticity, redact sensitive search terms, apply retention and handle account anonymisation/deletion. Recommendations are filtered through the latest-run view, which excludes currently unavailable listings; the algorithm, ranking quality, cold-start UI and model evaluation are future implementation. Popularity uses delivered order quantities, not private browsing histories.
- Firebase object keys are stored, not binary images. The application must enforce upload policies, signed URLs where needed, and Firebase access controls.
- Seller approval and moderation records reference reviewers; the backend must ensure they are administrators. Customer review ownership is derived from the purchased order item; backend must check that the caller is its buyer. Similarly, support case ownership, notification access, product edits, catalog moderation, role grants and every user-scoped read require backend checks. The schema rejects cross-seller order relationships but is **not** row-level security. Do not expose database access to browsers. No application role is granted yet. Provision a separate non-owner role with narrowly scoped grants and review direct-write restrictions/RLS or security-definer routines before using production. The migration functions are invoker functions; never call them using an actor ID from a request body. Use only the authenticated server context. Direct writes to commerce tables can bypass transaction routines and must not be used by application routes. Never give end users SQL access.

## Backend integration contracts

| Operation | Function / view | Contract |
|---|---|---|
| Browse/search | `marketplace.v_catalogue` | eligible published products, full-text search document and stock |
| Checkout | `marketplace.checkout(buyer_uuid, request_uuid, address_uuid, 'demo', 'delivery')` | server authenticates buyer; same request key returns same order; row locks and transaction rollback prevent partial checkout |
| Payment | `marketplace.confirm_demo_payment(buyer_uuid, payment_uuid, event_key)` | test only; idempotent demonstration confirmation |
| Cancel | `marketplace.cancel_seller_order(actor_uuid, seller_order_uuid, reason)` | buyer owner, seller owner or admin; unpaid pending/confirmed groups only |
| Fulfil | `marketplace.advance_seller_order(actor_uuid, seller_order_uuid, next_status, reason)` | approved owning seller or admin; valid status transition and paid demo order |
| Order details | `marketplace.v_order_totals`, `marketplace.v_seller_order_totals` | apply buyer/seller filters in authenticated backend |
| Ratings / seller analytics | `marketplace.v_product_ratings`, `marketplace.v_seller_sales` | views derive aggregate results; enforce applicable access |
| AI data | `marketplace.user_interactions`, `marketplace.v_recommendation_candidates` | opt-in events and eligible products |
| AI output | `marketplace.recommendation_runs`, `marketplace.recommendation_items`, `marketplace.v_current_recommendations` | latest run per consenting buyer; model to be implemented later |
| Cold start | `marketplace.v_popular_products` | sort delivered_units descending and use stable tie-breaking in API |

Use parameterised queries, explicit schema qualification, and server-derived actor IDs. Retry PostgreSQL deadlocks/serialization failures with bounded backoff and the same checkout request key. Cart routes should lock the parent cart before editing items to avoid lock-order deadlocks. No real payment confirmation may call the demo function.

## Requirement coverage and remaining work

This traceability summary describes database support, not finished user-facing functionality.

| Requirements | Database support | Remaining implementation |
|---|---|---|
| FR-001–020 | users, roles, subtype profiles, token hashes, seller approval | registration, password hashing/reset delivery, approval, access enforcement, account deletion/anonymisation |
| FR-021–050 | categories, products, SKUs, images, stock ledger, search indexes, wishlist | upload, moderation, search/filter/compare, inventory APIs, low-stock notification |
| FR-051–072 | persistent carts, checkout, seller groups, historical line totals, history | routes, checkout validation UI, tracking, receipts, paid returns/refunds |
| FR-073–090 | demo methods and payment events, refunds storage, address snapshots, shipment records | live payment/COD, refunds, fees, delivery integrations, future settlements |
| FR-091–103 | purchase-linked reviews, support cases, notifications | authorisation, moderation, notifications, communication |
| FR-104–141 | consent, interactions, model runs/ranked items, candidates, popularity, impressions/clicks | actual data collection, recommender, model evaluation, retention, consent UI |
| FR-142–161 | moderation fields, audit records, settings and aggregate views | administrative workflows, dashboard, reporting and export |
| NFR-001–013 | roles/constraints, hash storage, schema revokes | password algorithms, least privilege grants, authenticated API, TLS, validation, rate limits |
| NFR-014–029 | indexes, search vector, MWK types | performance tests, paging, responsive accessible low-data UI |
| NFR-030–042 | FKs, checks, transactional operations, historical snapshots | concurrency tests, recovery, backup/restore, production scaling |
| NFR-043–053 | modular schema, numbered SQL migration | modular backend, Docker Compose, API docs, browser testing, deployment |
| NFR-054–068 | opt-in, isolated buyer references, purge, fallback candidate views | lawful data policy, retention, access enforcement, AI quality tests |
| NFR-069–074 | rollback smoke test, schema inspection, history | automated coverage, integration/E2E, monitoring, health checks, deployment verification |
| BR-001–035 | keys, ownership composites, fixed precision, snapshots, stock locks, consent, status guards | role grant policy, workflow authorisation, review authorship, admin audit completeness |

## Verification status

The migration and tests were authored and statically reviewed, but were not executed on a PostgreSQL engine in the authoring environment. Live Neon execution, concurrency verification and security review are outstanding. A passing single-session smoke test does not demonstrate production readiness. No Git commit or push has been performed.
