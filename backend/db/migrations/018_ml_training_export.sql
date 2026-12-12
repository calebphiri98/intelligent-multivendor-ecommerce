-- Development-only ML export: no changes to existing records or runtime grants.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version=17) THEN RAISE EXCEPTION 'Migration 17 required'; END IF;
END $$;
CREATE VIEW ml_test_catalogue WITH (security_barrier=true) AS
 SELECT p.id AS product_id,p.category_id,c.name AS category_name,p.name,p.brand,p.description,
        (p.available_stock>0) AS in_stock
 FROM public_catalogue_products p JOIN categories c ON c.id=p.category_id;
CREATE VIEW ml_test_interactions WITH (security_barrier=true) AS
 SELECT i.id AS event_id,i.buyer_id,i.event_type::text AS event_type,i.product_id,i.category_id,i.occurred_at
 FROM user_interactions i JOIN privacy_preferences pp ON pp.buyer_id=i.buyer_id AND pp.personalization_enabled
 JOIN users u ON u.id=i.buyer_id AND u.status='active'
 JOIN user_roles ur ON ur.user_id=u.id AND ur.role_code='buyer'
 LEFT JOIN ml_test_catalogue p ON p.product_id=i.product_id
 LEFT JOIN categories c ON c.id=i.category_id AND c.active
 WHERE i.event_mode='test' AND i.occurred_at<=now()
 AND ((i.event_type='view' AND p.product_id IS NOT NULL)
 OR (i.event_type='search' AND i.product_id IS NULL AND c.id IS NOT NULL));
CREATE VIEW ml_test_ratings WITH (security_barrier=true) AS
 SELECT r.buyer_id,r.product_id,r.rating,r.occurred_at
 FROM rating_signals r JOIN privacy_preferences pp ON pp.buyer_id=r.buyer_id AND pp.personalization_enabled
 JOIN users u ON u.id=r.buyer_id AND u.status='active'
 JOIN user_roles ur ON ur.user_id=u.id AND ur.role_code='buyer'
 JOIN ml_test_catalogue p ON p.product_id=r.product_id
 WHERE r.event_mode='test' AND r.occurred_at<=now();
REVOKE ALL ON ml_test_catalogue,ml_test_interactions,ml_test_ratings FROM PUBLIC,marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(18,'Restricted development recommendation training export views');
COMMIT;
