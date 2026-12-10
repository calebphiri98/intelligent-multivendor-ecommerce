# Frontend Module 1 — React foundation

New `frontend/` application: React 19, React Router 7, Vite 7, plain CSS. `Marketplace Malawi` is a temporary display name, not a separate merchant identity. No database migrations or backend source changes. Install packages locally (`npm install`), retain the generated package-lock.json, run `npm test`, `npm run build` and `npm audit` before committing. No secrets in frontend code or Vite environment variables.

## Development
Run the existing backend on 127.0.0.1:5000 in development, with Firebase emulator if configured. Allow `http://127.0.0.1:5173` (and `http://127.0.0.1:4173` for preview) in backend CORS_ORIGIN. Run `npm run dev` in frontend and open `http://127.0.0.1:5173/`. Vite proxies `/api/v1` to the backend. The production host must route `/api/v1` to the actual API over HTTPS; the Vite dev proxy is not a production reverse proxy. Hash routes work without SPA rewrite rules. No hardcoded sample products, statistics or credentials. Payment configuration is not needed to exercise catalogue and auth; no real payment should be initiated.

## API contract
- Public: `GET /categories`, `GET /products` with `q`, `categoryId`, `sort`, `available`, `limit`, `offset`, `GET /products/:id`, `GET /products/:id/images/:imageId`.
- Auth: `POST /auth/login`, `POST /auth/register/buyer`, `POST /auth/register/seller`, `POST /auth/refresh`, `GET /auth/me`, `POST /auth/logout`.
- Authentication uses bearer tokens held in memory only. A full browser refresh clears the local session; sign in again. Access tokens are refreshed on demand with a single in-flight refresh per tab. Logout attempts server revocation and clears local state regardless of network outcome; a failed revocation is surfaced. No automatic retries for mutations. Backend authorisation remains authoritative. Administrator registration is not exposed. Pending sellers can see their approval status. Account landing pages are not yet functional business dashboards.

## Manual checks
1. Start backend and confirm readiness. Open home, verify real categories and published catalogue products, images or honest placeholders, loading/error/empty states.
2. Search, filter categories, sort by price, change pages and open a product. Verify prices in MWK and product details against API.
3. Log in with existing development buyer, seller and administrator accounts separately. Confirm role-specific landing pages and direct access to other role pages is redirected. Refresh profile and log out. Try bad password. Confirm tokens are not persisted to localStorage/sessionStorage and refreshing the tab requires sign-in.
4. Use synthetic registration data only to check new buyer/seller registration if desired (creates real development records; pending seller approval). Inspect on mobile and desktop.
5. Stop backend temporarily and verify an understandable error and retry; restart backend and retry.

## Not included yet
Cart, wishlist, checkout, PayChangu UI, buyer order pages, reviews, seller/admin business dashboards, password recovery UI, privacy controls and interaction recording, actual recommendations, production deployment and comprehensive UI tests. No new optional tracking is introduced. Existing backend security checks must be completed separately; this module is a development foundation, not production-ready. Frontend dependencies resolve during local install; lockfile is intentionally not fabricated.
