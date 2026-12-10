# Product reviews and ratings

Migration 011 extends the existing product_reviews table and exposes restricted SECURITY DEFINER operations. One review per purchased order item (a repeat purchase can qualify for a new review). Buyers list eligible delivered items, create and replace their own rating and optional text, and administrators publish/hide with an explicit expected state and reason. Edits require fresh moderation. Public responses omit customer identifiers and expose only eligible published reviews for visible products. Ratings and review counts are computed within the server's payment mode, not using the older unscoped v_product_ratings view. Render review text as plain text in the frontend. No new optional personalization events are written; review-derived personalization must be consent-gated in a later module.

All routes prefix /api/v1:
- GET /products/:id/reviews?limit=20&offset=0
- GET /buyer/reviews (eligible order items and any existing review)
- POST /buyer/order-items/:id/review (201)
- PUT /buyer/order-items/:id/review (200, full replacement)
- GET /admin/reviews?status=pending
- POST /admin/reviews/:id/status

Buyer body: `{ "rating": 5, "body": "Good product" }`. Admin body: `{ "expectedStatus": "pending", "status": "published", "reason": "Reviewed" }`. No seller write access. API uses test mode outside production and live mode in production. Database functions are limited to marketplace_api and owner; mode is selected by trusted backend configuration. No new package dependencies. Run automated tests and the owner-only rollback test using the existing synthetic sandbox order. The public visibility assertions in that SQL test run if the product remains publicly eligible. The test rolls back all review changes; it does not create payments or modify existing orders. SQL and HTTP test execution must be verified in the target environment.
