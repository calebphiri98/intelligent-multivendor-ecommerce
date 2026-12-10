# Product image management — local Firebase emulator

Migration 005 reuses `marketplace.product_images`; only the restricted `marketplace_api` role can invoke the new owner-controlled metadata function. Product edits (including alt text and ordering) return the product to draft. An approved seller can change only their own unarchived products; administrators may preview images but may not modify them. Public downloads query the existing public catalogue projection, and therefore only serve currently eligible published products. Binary responses use `Cache-Control: no-store` to limit stale access. The catalogue list includes `image_id` alongside the existing `image_object_key`.

## Local setup

From `backend`, install runtime packages: `npm install --save-exact firebase-admin sharp`; CLI dev dependency: `npm install --save-dev --save-exact firebase-tools`. Use a supported Node LTS and current JDK (21 recommended). Start `npx.cmd firebase emulators:start --only storage --project demo-intelligent-marketplace --import=.firebase-data --export-on-exit=.firebase-data` when the import directory exists; omit `--import` on the first run. Local emulator configuration binds to 127.0.0.1; direct client read/write rules deny all. Admin SDK bypasses client rules, so this is **not** a production security boundary. Never expose emulator ports publicly. The backend `FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199` environment variable enables the adapter; otherwise binary operations return 503. Actual cloud mode is deliberately not enabled. No Firebase credentials or billing required for this demo project. Apply migration 005 once using the owner on the existing Neon dev database. Keep emulator exports local and persistent; Neon metadata will outlive emulator data if exports are removed. Do not store sensitive or irreplaceable files in the emulator.

## HTTP endpoints (prefix /api/v1)

- `GET /products/:pid/images/:iid`: public image bytes (only published eligible products).
- `GET /seller/products/:pid/images`: private metadata list.
- `POST /seller/products/:pid/images`: raw image bytes, Content-Type image/jpeg, image/png, image/webp; 201 with metadata. Set alternative text with PATCH separately; no multipart needed. Maximum 5 MiB, 16 million pixels, nonanimated images; rotate/resize to at most 1600 pixels per side and re-encode WebP at quality 82. Up to 8 images per product.
- `PUT /seller/products/:pid/images/order`: JSON `{ "ids": ["uuid", "uuid"] }` with every image exactly once. Lowest position is primary.
- `GET /seller/products/:pid/images/:iid`: authenticated binary preview, including drafts.
- `PATCH /seller/products/:pid/images/:iid`: `{ "altText": "description" }` (maximum 300 chars).
- `DELETE /seller/products/:pid/images/:iid`: removes metadata and attempts object deletion; `{ "deleted": true, "cleanupPending": false }` indicates successful object cleanup.
- `GET /admin/products/:pid/images` and `GET /admin/products/:pid/images/:iid`: administrative metadata / binary review.

Private previews require Bearer authentication; frontend should fetch a blob with credentials and create/revoke an object URL. Metadata `url` is the public API path (404 for drafts). Public list cover URL is `/api/v1/products/{id}/images/{image_id}`. Do not render a cover URL if `image_id` is null.

## Testing and limitations

`npm test` includes mocked service/route checks and actual image encoding. `node scripts/smoke-storage.js` needs the local emulator and environment variable. `node scripts/smoke-images.js` needs the backend and emulator running and admin email/password passed via `MARKETPLACE_SMOKE_ADMIN_EMAIL` and `MARKETPLACE_SMOKE_ADMIN_PASSWORD`. Test records remain archived/inactive on success, and test images are deleted. An interrupted run can leave development records or objects. Upload rolls back metadata on storage failure; object cleanup is best effort. If a database commit response is lost, the object is retained for reconciliation. Deletion first revokes metadata visibility, then deletes the object; a failed deletion reports cleanupPending and logs the image ID. Durable cleanup jobs, production rate limiting, cloud IAM, cloud storage adapter and live cloud verification remain future work. Emulator data exports must not be committed. No real customer images should be uploaded to this development environment.
