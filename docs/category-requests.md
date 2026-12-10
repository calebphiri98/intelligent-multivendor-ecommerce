# Category requests (V016)

Approved sellers submit name, optional active parent and reason. The administrator reviews the request, with mandatory reason; approval creates an active official category or links an existing active matching category in the same parent. Rejection creates nothing. Sellers cannot approve or read other sellers' requests. Notifications and audit records are written transactionally. The runtime role has execute-only access to the new table via scoped functions.

Official slugs remain globally unique and immutable. New direct admin categories and proposals use lowercase ASCII words separated by hyphens; names with no ASCII letters/digits require an explicit valid slug via the legacy admin API. The legacy explicit-slug API remains supported. Existing categories are not renamed, merged or deleted. Duplicate names are checked per parent using normalized name; a globally colliding slug is rejected even under a different parent. No fuzzy synonym matching. Ten requests per seller per 24 hours, maximum twenty pending. Different sellers may propose the same missing category; approve the second against the first active category.

Seller routes: GET/POST `/api/v1/seller/category-requests`. Admin: GET `/api/v1/admin/category-requests`, POST `/api/v1/admin/category-requests/:id/decision` with expectedStatus=pending, status=approved/rejected, reason. Lists support status, limit and offset.

Apply `backend/db/migrations/016_category_requests.sql` as the database owner, then run `backend/db/tests/016_category_requests_rollback.sql` in the development database. Test needs an approved seller, active administrator and buyer. Backend startup now requires migrations 1–16. Restart Express after applying migration, refresh React. Test seller request, admin notification, approval, seller notification, category dropdown, duplicate, rejection, cross-role access.

No payment, catalogue product, authentication or recommendation logic changes. No new dependencies. Existing Firebase listener warning remains separate.
