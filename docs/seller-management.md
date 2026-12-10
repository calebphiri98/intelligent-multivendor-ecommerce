# Seller management and approval — migration 003

Apply after migrations 001 and 002 using the Neon migration owner. Backend continues using `marketplace_api`. No new tables or account credentials. Existing seller records are unchanged. Migration adds one index and three narrowly granted security-definer functions with fixed search paths. Actor IDs are derived from authenticated access tokens. The API account is trusted middleware, not an end-user database account; it already has identity reads from migration 002. Never expose its connection string to clients. These functions do not constitute general row-level security for arbitrary SQL issued as the API role.

## API (prefix `/api/v1`)

| Method | Path | Access |
|---|---|---|
| GET | /sellers | Public approved active sellers, `q`, `limit`, `offset` |
| GET | /sellers/storefront/:slug | Public approved active seller |
| GET | /sellers/me | Seller own profile |
| PATCH | /sellers/me | Seller own profile; suspended seller cannot edit |
| POST | /sellers/me/resubmit | Rejected seller, own profile only |
| GET | /sellers/me/dashboard | Seller own aggregate statistics, including historical orders |
| GET | /admin/sellers | Admin, optional `status`, `q`, `limit`, `offset` |
| GET | /admin/sellers/:id | Admin review |
| POST | /admin/sellers/:id/status | Admin transition, body `{action,reason}` |

Editable profile fields: `businessName`, `description`, `district`, `contactPhone`, `contactEmail`, `locationDetails`. Contact fields can be null; contact information is not returned from public endpoints. Slugs are immutable in this module. User identity, owner, status and review metadata cannot be set via PATCH. Storefront products, image uploads and approved seller product access will be implemented with the catalogue module.

Lifecycle: pending -> approved or rejected (admin); rejected -> pending (seller resubmission); approved -> suspended (admin); suspended -> approved (admin, active account required). Reject and suspend require reasons. No self-review. Invalid transition returns 409. Seller suspension hides the public storefront and catalogue via existing v_catalogue; it does not revoke buyer role or block seller login and historical order access. Later order processing must allow authorized resolution of historical orders. Review changes write audit logs atomically. Delivered order value includes delivery charges and is not a settlement or profit amount.

Run `npm.cmd test` after extracting, then start the backend and execute `node scripts/smoke-sellers.js` with `MARKETPLACE_SMOKE_ADMIN_EMAIL` and `MARKETPLACE_SMOKE_ADMIN_PASSWORD` supplied through temporary environment variables. The smoke test creates two synthetic accounts and exercises all lifecycle states, ending with a suspended seller if successful. Use a development database only. Existing demo accounts are not modified. Check audit records in Neon as owner. No email notifications are sent. Deployment and integration tests must be verified locally; no live Neon connection was used when preparing the module.
