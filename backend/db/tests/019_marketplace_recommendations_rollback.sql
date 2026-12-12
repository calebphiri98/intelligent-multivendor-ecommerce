-- Development database only. No fixture survives rollback.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE b uuid; other_b uuid; p uuid; c uuid; result jsonb;
BEGIN
 SELECT product_id,category_id INTO p,c FROM ml_test_catalogue ORDER BY product_id LIMIT 1;
 IF p IS NULL THEN RAISE EXCEPTION 'At least one published product required'; END IF;
 b:=register_marketplace_user('rec-fixture-'||gen_random_uuid()::text||'@example.invalid',repeat('x',64),'Recommendation fixture',NULL,'buyer',NULL,NULL,NULL,NULL);
 other_b:=register_marketplace_user('rec-fixture-'||gen_random_uuid()::text||'@example.invalid',repeat('x',64),'Other fixture',NULL,'buyer',NULL,NULL,NULL,NULL);
 UPDATE privacy_preferences SET personalization_enabled=true WHERE buyer_id IN (b,other_b);
 INSERT INTO user_interactions(buyer_id,event_type,product_id,category_id,event_mode) VALUES (b,'view',p,c,'test'),(b,'view',p,c,'live'),(b,'cart_add',p,c,NULL),(other_b,'view',p,c,'test');
 result:=recommendation_test_interests(b);
 IF result->>'enabled'<>'true' OR jsonb_array_length(result->'events')<>1 THEN RAISE EXCEPTION 'Mode or buyer isolation failed'; END IF;
 UPDATE privacy_preferences SET personalization_enabled=false WHERE buyer_id=b;
 result:=recommendation_test_interests(b);
 IF result->>'enabled'<>'false' OR jsonb_array_length(result->'events')<>0 THEN RAISE EXCEPTION 'Consent withdrawal failed'; END IF;
 IF jsonb_array_length(recommendation_test_interests(other_b)->'events')<>1 THEN RAISE EXCEPTION 'Other buyer affected'; END IF;
 IF NOT has_function_privilege('marketplace_api','marketplace.recommendation_test_interests(uuid)','EXECUTE') OR has_table_privilege('marketplace_api','marketplace.ml_test_interactions','SELECT') THEN RAISE EXCEPTION 'Incorrect API privileges'; END IF;
 RAISE NOTICE 'PASS: buyer isolation, mode filtering and consent withdrawal';
END $$;
ROLLBACK;
