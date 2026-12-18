-- Execute in an isolated development database only, as migration owner.
-- New disposable users, no alteration to any existing buyer. All writes roll back.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog,pg_temp;
DO $$
DECLARE b uuid; other_b uuid; p uuid; items jsonb; test_run uuid; live_run uuid; mode_name text;
BEGIN
 SELECT id INTO p FROM public_catalogue_products WHERE available_stock>0 LIMIT 1;
 IF p IS NULL THEN RAISE EXCEPTION 'Phase 5B requires an in-stock development product'; END IF;
 b:=register_marketplace_user('phase5b-'||gen_random_uuid()||'@example.invalid',repeat('x',64),'Disposable buyer',NULL,'buyer',NULL,NULL,NULL,NULL);
 other_b:=register_marketplace_user('phase5b-'||gen_random_uuid()||'@example.invalid',repeat('x',64),'Other disposable buyer',NULL,'buyer',NULL,NULL,NULL,NULL);
 items:=jsonb_build_array(jsonb_build_object('product_id',p,'score',0.8));
 PERFORM shopping_write(b,'privacy',NULL,NULL,false);
 IF record_interaction(b,'test','view',gen_random_uuid(),p,NULL,NULL)->>'reason' IS DISTINCT FROM 'consent_disabled' THEN RAISE EXCEPTION 'Disabled consent accepted event'; END IF;
 PERFORM shopping_write(b,'privacy',NULL,NULL,true);
 PERFORM shopping_write(other_b,'privacy',NULL,NULL,true);
 FOREACH mode_name IN ARRAY ARRAY['test','live'] LOOP
   IF record_interaction(b,mode_name,'view',gen_random_uuid(),p,NULL,NULL)->>'recorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'View not recorded'; END IF;
   IF record_interaction(other_b,mode_name,'view',gen_random_uuid(),p,NULL,NULL)->>'recorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Other buyer view not recorded'; END IF;
 END LOOP;
 test_run:=register_test_recommendation(b,'content',repeat('a',64),items);
 live_run:=register_live_recommendation(b,'content',repeat('a',64),items);
 IF test_run IS NULL OR live_run IS NULL THEN RAISE EXCEPTION 'Run missing'; END IF;
 IF record_interaction(b,'test','recommendation_click',gen_random_uuid(),p,NULL,test_run)->>'recorded' IS DISTINCT FROM 'true' OR record_interaction(b,'live','recommendation_click',gen_random_uuid(),p,NULL,live_run)->>'recorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Feedback missing'; END IF;
 PERFORM shopping_write(b,'privacy',NULL,NULL,false);
 IF EXISTS(SELECT 1 FROM user_interactions WHERE buyer_id=b) OR EXISTS(SELECT 1 FROM recommendation_runs WHERE buyer_id=b) OR EXISTS(SELECT 1 FROM recommendation_items WHERE run_id IN(test_run,live_run)) OR EXISTS(SELECT 1 FROM rating_signals WHERE buyer_id=b) THEN RAISE EXCEPTION 'Consent withdrawal did not purge optional data'; END IF;
 IF (SELECT count(*) FROM user_interactions WHERE buyer_id=other_b)<>2 THEN RAISE EXCEPTION 'Other buyer data changed'; END IF;
 IF jsonb_array_length(recommendation_test_interests(b)->'events')<>0 OR jsonb_array_length(recommendation_live_interests(b)->'events')<>0 THEN RAISE EXCEPTION 'Withdrawn history still visible'; END IF;
 IF register_test_recommendation(b,'content',repeat('a',64),items) IS NOT NULL OR register_live_recommendation(b,'content',repeat('a',64),items) IS NOT NULL THEN RAISE EXCEPTION 'Run accepted after withdrawal'; END IF;
 PERFORM shopping_write(b,'privacy',NULL,NULL,true);
 IF EXISTS(SELECT 1 FROM user_interactions WHERE buyer_id=b) OR EXISTS(SELECT 1 FROM recommendation_runs WHERE buyer_id=b) THEN RAISE EXCEPTION 'History resurrected on re-consent'; END IF;
 RAISE NOTICE 'PASS: consent withdrawal purges both modes and run items; other buyer retained; re-consent does not restore history';
END $$;
ROLLBACK;
