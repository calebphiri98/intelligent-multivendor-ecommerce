# Customer support and disputes (Module 9)

Migration 013 extends `support_cases` and adds append-only `support_messages`. Apply after 012 in the development Neon database. No extra dependencies. The server requires migration 013 on startup. Existing unclassified support cases (if any) remain intact but cannot be read by the new mode-scoped API until explicitly classified by a trusted migration.

## Scope and privacy

All endpoints are under `/api/v1/support/cases` and require an authenticated active marketplace account. Buyer and seller can open private general tickets; only buyers can file product/seller/order-related complaints. Product and seller references must refer to a public product or active approved seller. General/product/seller cases are private to opener and admins; a buyer's payment/delivery/order case is shared with the relevant seller and administrators. Frontend must disclose shared visibility before submission and warn not to include sensitive financial information or passwords. For private financial complaints, use a general ticket. Linked order cases require a PayChangu payment reference bound to the current mode (including pending or failed attempts); unbound orders use a general case. Mode is selected by the server (`production` live, other environments test). No client-supplied identity or mode. No attachment uploads, email, SMS, refunds, settlements or order mutations. All active admins have case oversight; the most recent handling admin is assigned automatically. Other admins may take over; assignment is not an access restriction. Notification previews are generic and routed to participants, with assigned admin preferred after assignment. No historical backfill.

## API

| Method | Path relative to `/api/v1/support/cases` | Body/query |
|---|---|---|
| GET | `/` | `status` optional; `limit` 1–50, `offset` 0–10000 |
| POST | `/` | `category`, `subject` (160), `description` (4000), category-specific reference |
| GET | `/:id` | Case details |
| GET | `/:id/messages` | `limit`, `offset`; chronological |
| POST | `/:id/messages` | `body` (4000) |
| POST | `/:id/status` | Admin only: `expectedStatus`, `status`, optional `priority`, `reason` (2000) |

Categories: `general` no reference; `product` requires `productId`; `seller` requires `sellerId`; `payment`, `delivery`, `order` require `sellerOrderId`. All references are UUIDs. Initial state open and priority normal. Status transitions: open → reviewing → resolved → closed; resolved → reviewing permitted; closed terminal. Admin may change priority without a state change while open/reviewing. Priority values low/normal/high/urgent. Messages allowed only in open/reviewing. Status transitions lock the case and check expected state. Resolution is recorded when resolved, cleared on reopening, preserved on closure; audit stores reasons and prior state. Treat all message content as plain text, never HTML. No deletion or edits via API.

Run `npm test` and `npm run db:check`. Run `db/tests/013_support_rollback.sql` against the development Neon database containing the known sandbox order; it uses temporary users/cases and rolls back. Sequence values may advance. It does not call PayChangu, mutate orders or initiate payment. Test production separately before deployment. Ticket deduplication/idempotency, abuse throttling and retention rules are deferred; do not deploy without reviewing those controls.
