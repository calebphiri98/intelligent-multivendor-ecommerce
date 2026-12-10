# In-app notifications

Migration 012 extends the existing `marketplace.notifications` table. Apply after migration 011. It adds recipient-scoped entity references, payment-mode filtering and inbox pagination. The existing read timestamp is reused. No credentials or dependencies are required.

## Events

Seller applications/resubmissions and submitted products alert active administrators. Seller status changes and product publication/rejection alert their owners. A new verified PayChangu payment event alerts its buyer and each non-cancelled seller order's owner. Verified paid fulfilment status changes alert the buyer; delivery also alerts the seller. Newly pending reviews alert administrators; published/hidden reviews alert the buyer. Same-status updates and repeated successful verification do not repeat notifications. Events and inbox writes are part of the originating database transaction. No historical backfill. Unpaid orders and cancellation of unbound payments are not notified by this module. Editing a review that was already pending does not send another moderation alert.

Financial notifications and verified review notifications are filtered by server-selected payment mode (development test, production live); seller and product moderation are non-financial and mode-neutral. Use separate production and development databases. No direct client notification creation, no arbitrary recipient selection, no messages containing addresses, payment credentials or transaction references. Users receive only their own notifications, including administrators. In-app notifications are operational records independent of optional recommendation consent.

## REST API

All endpoints require a bearer access token for buyer, seller or admin. Prefix `/api/v1`.

- `GET /notifications?limit=20&offset=0&unread=true`: returns `items`, `unreadCount` (all unread in the selected mode), `limit`, `offset`, `hasMore`. `unread` defaults false. Limit 1–50, offset 0–10000.
- `POST /notifications/:id/read` with `{}`: returns `notification` containing `id` and `read_at`; repeated calls preserve the timestamp. Other recipients and modes return 404.
- `POST /notifications/read-all` with `{}`: returns `updated`, the number marked read. The update covers only the authenticated inbox and server-selected mode.

Items have `id`, `kind`, `title`, `body`, `entity_type`, `entity_id`, `read_at`, `created_at`. Frontend must route by allowlisted entity types and continue enforcing resource authorization. Responses use no-store caching.

## Verification

Run `npm run db:check` and `npm test`. Then execute `db/tests/012_notifications_rollback.sql` in the development Neon SQL editor. It creates synthetic users, product, checkout, simulated verified payment event, fulfilment and review entirely inside a transaction and ends in ROLLBACK. No external payment API is called. PostgreSQL sequence numbers may advance even on rollback. Do not run on production. This verifies SQL operations, not external webhook delivery. Automated route tests use mocked services; live HTTP notification inbox testing remains recommended.

No email, SMS, push delivery, scheduling, retention cleanup, low-stock alerts, or unread polling frontend is included. Future support case notifications can be added with their module. For deployment use a separate database, restrict access and configure monitoring. Do not commit secrets or local Firebase data.
