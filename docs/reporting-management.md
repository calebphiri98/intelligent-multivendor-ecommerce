# Administration and reporting

Migration 014 introduces one read-only, SECURITY DEFINER report function with a fixed search path, explicit role checks and narrowly granted execution. The authenticated actor and server-selected payment mode are bound by the service; clients cannot select another seller, role or payment mode. Seller reports require an active user with an approved seller profile. No payment, stock or order writes are made by the reports.

## Endpoints

- GET `/api/v1/admin/reports/summary` — administrator only.
- GET `/api/v1/seller/reports/summary` — approved active seller only.

Use a Bearer access token. All responses are private and `Cache-Control: no-store`.

Query: `from=2026-12-01&to=2026-12-31&bucket=day&lowStock=5`. Dates are inclusive local calendar dates in Africa/Blantyre. Defaults: last 30 calendar days ending today (or ending at supplied `to`), daily buckets, stock threshold 5. Allowed buckets: day/week/month/year. Weekly buckets start Monday. Bucket labels may precede `from` for partial weeks/months/years, but amounts include only selected dates. Max daily window 366 days, other buckets 1827 days; threshold 0–1000. Dates 2000–2100. Empty buckets are zero-filled. Money is returned as exact decimal strings in MWK.

## Financial meaning

`financial` and `salesTrend` count currently paid PayChangu receipts with matching `paychangu_verified` payment-event evidence, by payment date. Admin counts parent orders and receipts once, not once per vendor. Seller allocation is the sum of order-item price snapshots plus the delivery fee for the seller's non-cancelled order groups. The ranking of sellers uses the same allocation. This is not a payout, platform commission, net profit, bank settlement or net-of-refund figure. Refunded and partially refunded payments are excluded entirely in this version. Cancelled groups are excluded from allocations and product/category rankings. Products and categories rank by units, then identifier, with current names/categories, not historical category snapshots. Product and category amounts exclude delivery fees. Each top list is capped at ten. Distinct buyers are aggregate counts, not identities. `paidOrderGroupsByStatus` is the current status of groups whose parent receipt falls inside the selected payment-date window; it is not a count of all placed orders or delivery dates.

`current` is a current snapshot independent of date range: product states, active low-stock SKUs for nonarchived products (count plus first 50 ordered by stock/id), support states scoped to authorised cases and payment mode, and admin-only account/role/seller counts. Identity and catalogue data are not separated into test/live environments by the original schema. Admin category count is active categories; seller category count is categories represented in their own catalogue. Role counts count role memberships, not necessarily unique persons across roles. Sandbox/live separation applies to financial and mode-bound support metrics, not global catalogue/account figures. Unbound orders and non-PayChangu payments are excluded from paid metrics. No export, refund, payout, custom commission, or historical status reporting is included.

The rollback test uses the existing synthetic paid order, compares independently calculated totals in both payment modes, and creates a temporary empty seller to test scope. It does not initiate any payment. Run on the development database as migration owner; inspect the PASS notice before proceeding. HTTP tests use mock services; actual Neon query behavior must be verified in the development environment.
