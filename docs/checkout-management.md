# Multi-vendor checkout (migration 008)

Requires migrations 001–007. The existing database checkout and cancellation functions perform transactional writes. The new SECURITY DEFINER wrappers expose only authenticated actor-scoped operations to the restricted API role. A new checkout_requests table binds each successful idempotency key to its original request payload. No new npm dependencies.

## API (prefix /api/v1)

- Buyer GET/POST /buyer/addresses: list/create own address (recipient, phone, district, cityOrArea, addressLine, optional landmark). Maximum 20. Editing, default selection and deletion deferred.
- Buyer POST /buyer/checkout: requestKey (new UUID per deliberate order), addressId, fulfillment (delivery/collection), lines (array of skuId, quantity, unitPrice exact decimal string from cart). Client should retain the same key and payload on network retry. A mismatch returns 409. The immutable actual order lines are compared against the submitted quote inside the transaction; mismatches roll back order, stock, payment and cart changes. 201 new, 200 replay. No real payment or delivery fee is charged; the payment record is pending demo only. A saved address is currently required for collection too.
- GET /buyer/orders and /buyer/orders/:id: own parent orders; list supports limit (1–25), offset (0–10000). Detail includes seller groups and payment history.
- GET /seller/orders and /seller/orders/:id: seller's own groups (not parent order IDs). Suspended sellers with active accounts can read their history.
- GET /admin/orders and /admin/orders/:id: all seller groups.
- POST /buyer/order-groups/:id/cancel, /seller/orders/:id/cancel, /admin/orders/:id/cancel: own/authorized group, body {reason}. Unpaid pending/confirmed groups only; cancellation restores stock and adjusts pending payment records. Paid cancellation/refund and fulfilment are deferred. No purchase behaviour event yet; record it only after successful payment in the next module.

## Verification
Apply 008 via Neon SQL editor. Run npm run db:check, npm test, then start the API with the existing Firebase emulator. Run node scripts/smoke-orders.js with MARKETPLACE_SMOKE_ADMIN_EMAIL and MARKETPLACE_SMOKE_ADMIN_PASSWORD securely provided in the environment. Smoke test creates separate synthetic records; cancels its orders, archives products and suspends sellers on success; failures can leave partial synthetic fixtures. No real customer accounts are modified. A successful test does not constitute production payment/security verification; simultaneous multi-buyer checkout load and recovery of abandoned pending orders still need testing.
