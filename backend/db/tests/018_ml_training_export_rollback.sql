-- Development database only. Uses a disposable buyer and rolls back all changes.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE b uuid; p uuid; c uuid; good uuid:=gen_random_uuid(); live_id uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid(); cat_event uuid:=gen_random_uuid();
BEGIN
 SELECT product_id,category_id INTO p,c FROM ml_test_catalogue ORDER BY product_id LIMIT 1;
 IF p IS NULL THEN RAISE EXCEPTION 'At least one published product is needed for this check'; END IF;
 b:=register_marketplace_user('ml-fixture-'||gen_random_uuid()::text||'@example.invalid',repeat('x',64),'ML rollback fixture',NULL,'buyer',NULL,NULL,NULL,NULL);
 UPDATE privacy_preferences SET personalization_enabled=true WHERE buyer_id=b;
 INSERT INTO user_interactions(id,buyer_id,event_type,product_id,category_id,event_mode) VALUES
 (good,b,'view',p,c,'test'),(live_id,b,'view',p,c,'live'),(legacy,b,'cart_add',p,c,NULL),(cat_event,b,'search',NULL,c,'test');
 IF (SELECT count(*) FROM ml_test_interactions WHERE buyer_id=b)<>2 OR NOT EXISTS(SELECT 1 FROM ml_test_interactions WHERE event_id=good) OR NOT EXISTS(SELECT 1 FROM ml_test_interactions WHERE event_id=cat_event) THEN RAISE EXCEPTION 'Test event scoping failed'; END IF;
 UPDATE users SET status='suspended' WHERE id=b;
 IF EXISTS(SELECT 1 FROM ml_test_interactions WHERE buyer_id=b) THEN RAISE EXCEPTION 'Inactive buyer included'; END IF;
 UPDATE users SET status='active' WHERE id=b;
 UPDATE privacy_preferences SET personalization_enabled=false WHERE buyer_id=b;
 IF EXISTS(SELECT 1 FROM ml_test_interactions WHERE buyer_id=b) OR EXISTS(SELECT 1 FROM ml_test_ratings WHERE buyer_id=b) THEN RAISE EXCEPTION 'Opt-out guard failed'; END IF;
 IF has_table_privilege('marketplace_api','marketplace.ml_test_interactions','SELECT') OR has_table_privilege('marketplace_api','marketplace.ml_test_ratings','SELECT') OR has_table_privilege('marketplace_api','marketplace.ml_test_catalogue','SELECT') THEN RAISE EXCEPTION 'API gained ML export access'; END IF;
 RAISE NOTICE 'PASS: test mode isolation, legacy exclusion, active buyer, consent and API permission checks';
END $$;
ROLLBACK;
