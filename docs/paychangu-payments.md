# PayChangu hosted checkout (module 6B)

Adapted from the supplied PayChangu learning project; no credentials copied. Uses native Node fetch and existing Express/PostgreSQL. Apply migration 009 after 008. New checkouts have pending PayChangu payment rows; old unpaid demo rows can be upgraded when initiated. No public demo confirmation endpoint. Original checkout still uses its internal demo placeholder before converting the new row atomically.

## Configuration (backend environment only)

- PAYCHANGU_SECRET_KEY: merchant secret key (test key for development). Never commit or expose to browser.
- PAYCHANGU_MODE=test (default); test aliases accepted in provider replies: test/sandbox.
- PAYCHANGU_MERCHANT_TAG=your-account-label (non-secret stable label; change only when switching actual merchant). This label is operator-managed, not a provider account ID. Keep separate databases for test and live; do not reuse development data in production.
- PAYCHANGU_CALLBACK_URL=http://127.0.0.1:5000/api/v1/payments/paychangu/return (local placeholder; public HTTPS URL may be required by provider).
- PAYCHANGU_RETURN_URL=same as above. Production frontend should handle return and use authenticated verify; never trust query params.
- PAYCHANGU_WEBHOOK_SECRET: optional for local manual verification; required for live. Configure dashboard HTTPS endpoint POST /api/v1/payments/paychangu/webhook. Raw body HMAC SHA-256 Signature header, constant-time check, requery provider.
- Live requires NODE_ENV=production, PAYCHANGU_MODE=live, PAYCHANGU_ENABLE_LIVE=YES, HTTPS URLs and webhook secret. Configure in hosting secret manager. Do not switch until pending transactions reconciled; merchant keys must match merchant tag. Current application is NOT production-ready.

## APIs

Authenticated buyer POST /api/v1/buyer/orders/:orderId/payment/initiate (empty JSON), GET /api/v1/buyer/orders/:orderId/payment, POST /api/v1/buyer/orders/:orderId/payment/verify (empty JSON). Admin GET and POST verify under /api/v1/admin/orders/:orderId/payment. Admin payment routes use parent order UUID, not seller group UUID. Public POST /api/v1/payments/paychangu/webhook receives signed provider events; GET /api/v1/payments/paychangu/return displays neutral instructions only. Frontend holds parent order ID through redirect; on return, authenticated verification must read persisted order status. No client amount, currency, merchant, reference or status accepted.

## Reconciliation and limitations

One reserved transaction reference per payable order; reuse saved hosted URL. An ambiguous initiation is never retried automatically (provider idempotency not assumed). Pending, unsuccessful or mismatched responses do not mark paid; mismatch including overpayment needs reconciliation. Cancellation of initiated payments is blocked to avoid releasing stock before a late payment. Automated expiry, abandoned/failed session recovery, refunds, scheduled reconciliation, seller payouts, and fulfillment APIs are outstanding. Test payments mark paid only in the development database and do not create purchase interactions. Verified live payments record a purchase event for each distinct product only if consent is enabled. A paid test record must never be fulfilled in production. Merchant settlement depends on provider account/KYC and configuration; no automatic seller splits.

## Testing

Run npm test and db:check. `node scripts/smoke-paychangu.js` with admin credentials via temporary env, backend configured in TEST mode, opens no browser itself and never initiates a direct charge. It creates isolated records, requests a hosted sandbox checkout, tests isolation, replay and cancellation guard, then asks you to manually complete sandbox checkout and type VERIFY. If verification fails or is interrupted, retain order ID and reconcile using admin verify; never delete or reset payment records to retry. Synthetic paid order is retained. `smoke-orders.js` has updated expected method from demo to paychangu; re-run to validate cancellation before initiating external payment.

Provider docs: https://developer.paychangu.com/docs/standard-checkout ; https://developer.paychangu.com/docs/transaction-verification ; https://developer.paychangu.com/docs/webhooks ; https://developer.paychangu.com/docs/api-keys
