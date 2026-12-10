# Backend module 4A — Product catalogue and categories

## Installation
Apply `backend/db/migrations/004_catalogue.sql` once in the existing Neon database as its migration owner. This requires migrations 1–3 and the restricted `marketplace_api` login. Merge this patch into the existing repository, retaining the current `.env`, prior modules and installed dependencies. Stop the server before replacing `src/app.js` and `src/server.js`. `npm.cmd test` should report 33 tests (24 existing and 9 new); start with `npm.cmd run dev`. The health and startup checks require migrations 1–4. The original `db:check` command still verifies migration 1 only.

Run `node scripts/smoke-catalogue.js` against the running local development server, with `MARKETPLACE_SMOKE_ADMIN_EMAIL` and `MARKETPLACE_SMOKE_ADMIN_PASSWORD` supplied privately in the process environment. It creates two synthetic sellers, two categories and one product. On success it archives the product, deactivates the categories, suspends the synthetic businesses and logs out sessions; records remain for audit. On failure, some synthetic records may remain active; inspect before rerunning. Never run it against production.

## API contract
All routes are under `/api/v1`.

| Method | Path | Access / input |
|---|---|---|
| GET | `/categories` | Public; active categories |
| GET | `/products` | Public; `q`, `categoryId`, `sellerId`, `minPrice`, `maxPrice`, `available=true`, `sort=newest/price_asc/price_desc/relevance`, `limit`, `offset` |
| GET | `/products/:id` | Public; eligible listing and active SKUs |
| GET | `/seller/products` | Seller; `status`, `limit`, `offset` |
| POST | `/seller/products` | Approved seller; create draft and initial SKUs atomically |
| GET | `/seller/products/:id` | Seller; own listing only |
| PATCH | `/seller/products/:id` | Approved seller; own listing description/category/attributes |
| POST | `/seller/products/:id/submit` | Approved seller; empty body |
| POST | `/seller/products/:id/archive` | Approved seller; empty body |
| GET | `/admin/categories` | Admin; all categories |
| POST | `/admin/categories` | Admin; name, slug, optional parentId |
| PATCH | `/admin/categories/:id` | Admin; name and/or active |
| GET | `/admin/products` | Admin; status, limit, offset |
| GET | `/admin/products/:id` | Admin; listing detail |
| POST | `/admin/products/:id/status` | Admin; action approve/reject/remove, reason required for reject/remove |

Create product example (replace category UUID with an active category):

```json
{"name":"Cotton T-shirt","categoryId":"c63eae92-1445-4f0e-8fee-8db8d990b927","description":"Cotton fabric","brand":"Example","attributes":{"material":"cotton"},"skus":[{"skuCode":"TEE-M","label":"Medium","options":{"size":"M"},"price":"12000.00","stock":10},{"skuCode":"TEE-L","label":"Large","options":{"size":"L"},"price":"12000.00","stock":8}]}
```

Prices are positive decimal strings, not JS floating point inputs. The optional salePrice must be lower than price. Initial stock is a nonnegative integer; the existing stock-audit trigger records initial quantities. One SKU suffices for a simple product. Product attributes and SKU options are small objects of string values. The API generates a slug unless one is supplied. Public search uses PostgreSQL full-text search over existing name, brand and description; price filtering and sorting use minimum active SKU price. Category filtering selects the exact category (not descendants). Public results expose object keys when they exist, not fabricated image URLs. Private listing reads include inactive SKUs and moderation history fields.

## Design decisions
- Product metadata edits return a listing to draft (including formerly published products); seller submits for review. Only pending products may be approved or rejected. Archived products remain historical and cannot be edited. Admin removal archives with a reason.
- Category parent and slug are fixed after creation. Deactivation requires active children to be deactivated first. Re-activation requires an active parent. Inactive categories hide products without destroying history. Root/child category mutations are serialized.
- Seller writes require an approved business and active seller role. Private reads still allow sellers to see their own records when pending/suspended. Cross-seller product IDs return 404. Public projections exclude moderation data and hide listings from inactive/suspended businesses and categories.
- SQL functions are SECURITY DEFINER with fixed search paths, explicit actor checks and narrow execute grants. The API role does not gain direct catalogue write privileges or access to private catalogue tables. The backend is trusted to derive actor IDs from authenticated tokens; the DB role is not an end-user security boundary if its credentials are compromised. Keep it private. Existing V002 grants are unchanged.
- Initial creation of product/SKUs and audit logs is atomic. Existing checkout/stock triggers are retained. Concurrent conflicting edits may return a conflict; retry after fetching current state. Concurrency/load testing remains outstanding.
- This is the catalogue portion of FR-021–032 and FR-041–048, plus initial SKU creation and stock recording. SKU changes/stock adjustment, Firebase Storage upload/deletion, image metadata CRUD, seller storefront branding and richer category filtering are next steps. Images are not required for publication in this interim module. No credentials or image data are included; actual image upload is NOT yet implemented. No AI algorithm is introduced.

## Verification status
All new JavaScript files were syntax checked, and eight service tests passed locally. The HTTP route test and SQL migration/smoke tests require the user's installed dependencies and Neon environment. No live database changes or Git pushes were made by this package. The full release still needs security, concurrency, performance and production tests.
