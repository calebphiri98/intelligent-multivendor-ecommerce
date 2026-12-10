# Inventory and SKU management (migration 006)

Apply after verified migration 005 and product image module. No extra dependencies. Apply SQL as database owner, run `npm run db:check`, `npm test`, start backend and run `node scripts/smoke-inventory.js` with `MARKETPLACE_SMOKE_ADMIN_EMAIL` and `MARKETPLACE_SMOKE_ADMIN_PASSWORD` temporarily set. Smoke test uses synthetic sellers/categories/product and archives/deactivates/suspends them on success; failure can leave active test data. Do not run on production. No actual secrets in repository.

## API (prefix `/api/v1`)

| Method | Path | Role |
| --- | --- | --- |
| GET | `/seller/products/:pid/skus` | Owner seller |
| POST | `/seller/products/:pid/skus` | Approved owner seller |
| PATCH | `/seller/products/:pid/skus/:kid` | Approved owner seller |
| POST | `/seller/products/:pid/skus/:kid/stock` | Approved owner seller |
| GET | `/seller/products/:pid/skus/:kid/history` | Owner seller |
| GET | `/admin/products/:pid/skus` | Admin |
| GET | `/admin/products/:pid/skus/:kid/history` | Admin |

Bearer access token required. Create body: `{ "skuCode":"SHOE-M", "label":"Medium", "options":{"size":"M"}, "price":"15000.00", "salePrice":null, "stock":10 }`. PATCH accepts label, price, salePrice (null clears), active. Price fields are positive decimal strings, sale price must be lower. SKU code and option identity are immutable; use another SKU for new variation. Max 50 SKUs including inactive; no hard deletion and at least one active SKU required. Archive the product to retire it. Creation/edits return product to draft and require approval; stock alone does not change product status. Suspended sellers cannot write, archived products cannot be changed. 

Stock body: `{ "expectedStock":10, "newStock":18, "reason":"New delivery" }`. Absolute quantity compare and update under row locks, not a delta. Stale value or conflicting product state returns 409; refresh and reconcile before retry. This protects simultaneous writes based on the same differing quantity but is not a version counter or idempotency key: an intervening adjustment that returns to the same quantity is not detected. Quantity 0–100,000,000 for new values. Stock changes on inactive SKUs allowed for reconciliation. The original stock_audit trigger records before/after quantities, actor and reason; no duplicate movement insert. History is immutable and paginated (`limit` 1–100, `offset` 0–100000), newest first. Seller history excludes actor IDs. List includes SKU flags and counts; low stock is 1–5 units, zero is out of stock. Inactive units excluded from available stock. No automatic notifications or supplier procurement yet. Checkout/cancellation integration remains a future test; existing checkout locks may contend and 409 conflicts must be refreshed. No direct table writes granted to API account; SECURITY DEFINER functions recheck actor role and ownership. Backend supplies actor from authentication context; DB API credential must remain secret.
