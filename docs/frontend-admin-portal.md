# Administrator portal

Admin-only React routes under `/admin/*` use existing authenticated APIs. No new dependencies, migrations or backend modifications. The browser uses the existing in-memory session and route-role checks; Express and PostgreSQL enforce authorization and all transitions. No credentials or real financial data are included in this patch.

- `/admin/sellers`: paginated list, status filter, approve/reject pending, suspend approved, reactivate suspended. Reasons required for rejection and suspension.
- `/admin/categories`: create with unique slug and optional active parent; rename or enable/disable existing category. No destructive deletion.
- `/admin/products`: status filter, review product data, variants and private image previews; approve/reject pending or archive unarchived products with a reason. Confirm moderation decisions.
- `/admin/orders`: seller-order group list, group history and shipment data; payment status and independent provider verification use parent order ID, never the group ID. Administrative transitions require verified payment in the configured mode, expected current status and reason. Only use administrator delivery confirmation when actual receipt has been verified; sandbox demonstration may use fictional shipment data.
- `/admin/reviews`: verified purchase reviews, publish or hide with reason and expected state.
- `/admin/reports`: verified paid receipts, counts, seller and product status, active roles, support, trends, top sellers/products/categories and low stock. Receipts are not profit or payouts. Catalogue/inventory/account snapshots are not mode-specific.
- `/admin/notifications`: inbox, unread count and mark read.
- `/admin/support`: list, reply, priority and state transitions; reason required. Cases and messages scoped by existing backend rules.

## Acceptance
Run `npm test` and `npm run build` from frontend. Sign in as administrator; verify seller list, create a development category and approve a pending seller product after reviewing details and photographs. Confirm public visibility. In test mode find Order 9, verify existing paid parent payment, apply confirmed/processing/ready/dispatched with separate truthful sandbox reasons and fictional tracking; return to buyer and confirm receipt, then review and moderate. Do not create another payment. Check notification and support operations, mobile layout, and that buyer and seller cannot access admin pages or protected admin APIs. No live database/browser testing was performed while preparing this ZIP.

Limitations: no user account suspension, refunds, payouts, audit-log browser, category deletion or cancellation controls added; existing API authorization is unchanged. Existing Firebase PassThrough listener warnings require separate tracing. Orders API has no hasMore flag; next page is offered when the current page contains 20 groups and may show an empty final page. Payment verification requires the matching PayChangu configuration.
