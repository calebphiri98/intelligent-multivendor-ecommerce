# Authentication and role-based access control — Module 2

## Installation order
1. Stop the development server. Merge this overlay at repository root. Only `backend/src/app.js` and `backend/src/server.js` replace existing files. Preserve `.env`, package files and migration 001.
2. In Neon SQL Editor select the existing main/neondb marketplace database, using the schema owner, and run `backend/db/migrations/002_authentication.sql` exactly once. It is transactional and grants only identity-related permissions to the existing `marketplace_api` role.
3. From backend run `npm.cmd run db:check`, `npm.cmd test`, `npm.cmd run dev`. Readiness now requires migration 2 as well as migration 1. The original db:check script still verifies migration 1.
4. Optionally run `node scripts/smoke-auth.js` in another backend terminal, only against a development database. It creates two synthetic accounts, uses random passwords and logs no tokens. It does not clean up those accounts. Never run against customer production data.

## Endpoints (prefix /api/v1/auth)

| Method | Path | Body / authorization |
|---|---|---|
| POST | /register/buyer | email, password, fullName, optional phone |
| POST | /register/seller | same plus businessName, district, optional description |
| POST | /login | email, password |
| POST | /refresh | refreshToken |
| GET | /me | Bearer access token |
| PATCH | /me | Bearer token; fullName and/or phone |
| POST | /logout | Bearer token |
| POST | /change-password | Bearer token; currentPassword, newPassword |
| POST | /forgot-password | email; configured SMTP required |
| POST | /reset-password | token, newPassword |

Registration/login/refresh return `accessToken`, `refreshToken`, `tokenType`, `expiresIn`, `refreshExpiresIn`, and public identity `user`. Access tokens are opaque 256-bit random values, valid for at most 15 minutes. Refresh tokens rotate and have a seven-day session lifetime; refresh replay revokes that session. Store hashes only in PostgreSQL. A password reset/change revokes all sessions. Use TLS in deployed environments. Client should serialize refresh requests and must not log tokens; browser storage strategy to be implemented during frontend development. Do not expose raw tokens to analytics or persistent browser local storage. Password hashes use Node scrypt (N=32768,r=8,p=3) with random salts. Existing prototype accounts with any other hash format require a controlled migration/reset.

The public registration routine cannot assign admin rights. Seller registration starts pending; seller approval and seller business permissions are implemented in subsequent modules. The backend derives identity from the access token; never trust actor IDs from request bodies. `requireAuth` and `requireRole` can be reused by future modules; ownership checks still need to be added to every seller endpoint. Database role is a trusted backend service role with identity-wide read access, not per-user RLS; do not expose it to browser clients. Rate limits are in memory, IP-based and single-process; deploy a trusted proxy configuration and distributed rate limit before production. Uniform recovery responses are used for known and unknown accounts, but delivery timing can vary; production needs queue-based delivery and account-level throttling. No real messages are sent with default configuration.

## Optional password recovery delivery

Do not configure SMTP until an authorised mailbox and frontend HTTPS reset page exist. To enable, install `nodemailer` using `npm.cmd install nodemailer`, then add SMTP_HOST, SMTP_PORT (465 or 587), SMTP_USER, SMTP_PASSWORD, SMTP_FROM and PASSWORD_RESET_URL to the existing private `.env`. The reset URL must be an HTTPS URL without a query or fragment. The backend sends the token in a URL fragment; the future React page must read and clear it, then POST token/newPassword to reset endpoint. Never commit `.env`. Without SMTP, forgot-password returns 503 RECOVERY_UNAVAILABLE. Email verification, account deletion, approval, distributed abuse controls, durable email queue, token cleanup, and full integration/concurrency/security testing remain outstanding.

## Administrator provisioning

Run `node scripts/create-admin.js` only with a direct owner URI in MARKETPLACE_OWNER_URL, and MARKETPLACE_ADMIN_EMAIL, MARKETPLACE_ADMIN_NAME, MARKETPLACE_ADMIN_PASSWORD supplied securely in the process environment. The CLI creates a new admin and audit record transactionally; it refuses duplicate email by database constraint. Do not use the owner account for the running API. Never save owner credentials in .env or Git.

## Verification status

JavaScript syntax checks and an isolated password/token cryptographic smoke check were executed during preparation. Full tests require installed Express dependencies, and migration/runtime integration needs the user's Neon connection. No live database changes or GitHub pushes were made by the assistant.
