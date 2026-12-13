BEGIN;
SET LOCAL search_path=marketplace,pg_catalog,pg_temp;
DO $$ DECLARE b uuid; a uuid; p uuid; tid uuid; lid uuid; items jsonb; m jsonb; v text; s text; f text;
BEGIN
 FOREACH v IN ARRAY ARRAY['ml_live_catalogue','ml_live_interactions','ml_live_ratings'] LOOP
  IF to_regclass('marketplace.'||v) IS NULL OR has_table_privilege('marketplace_api','marketplace.'||v,'SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Unsafe live view: %',v; END IF;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['recommendation_live_interests(uuid)','recommendation_live_als_signature()','register_live_recommendation(uuid,text,text,jsonb)','live_recommendation_metrics(uuid)'] LOOP
  IF NOT has_function_privilege('marketplace_api','marketplace.'||f,'EXECUTE') THEN RAISE EXCEPTION 'Missing API grant: %',f; END IF;
 END LOOP;
 SELECT id INTO p FROM public_catalogue_products WHERE available_stock>0 LIMIT 1;
 SELECT id INTO a FROM users WHERE is_active_role(id,'admin') LIMIT 1;
 IF p IS NULL OR a IS NULL THEN RAISE NOTICE 'PASS: structural checks; fixture-dependent checks skipped (empty catalogue or no admin)'; RETURN; END IF;
 b:=register_marketplace_user('mode-fixture-'||gen_random_uuid()::text||'@example.invalid',repeat('x',64),'Mode fixture',NULL,'buyer',NULL,NULL,NULL,NULL);
 items:=jsonb_build_array(jsonb_build_object('product_id',p,'score',0.8));
 IF register_live_recommendation(b,'content',repeat('a',64),items) IS NOT NULL THEN RAISE EXCEPTION 'Live consent bypass'; END IF;
 UPDATE privacy_preferences SET personalization_enabled=true WHERE buyer_id=b;
 PERFORM record_interaction(b,'test','view',gen_random_uuid(),p,NULL,NULL);
 IF EXISTS(SELECT 1 FROM ml_live_interactions WHERE buyer_id=b) THEN RAISE EXCEPTION 'Test data leaked into live view'; END IF;
 PERFORM record_interaction(b,'live','view',gen_random_uuid(),p,NULL,NULL);
 IF (SELECT count(*) FROM ml_live_interactions WHERE buyer_id=b)<>1 OR (SELECT count(*) FROM ml_test_interactions WHERE buyer_id=b)<>1 THEN RAISE EXCEPTION 'Mode separation failed'; END IF;
 IF jsonb_array_length(recommendation_live_interests(b)->'events')<>1 THEN RAISE EXCEPTION 'Wrong live interests'; END IF;
 tid:=register_test_recommendation(b,'content',repeat('a',64),items);
 lid:=register_live_recommendation(b,'content',repeat('a',64),items);
 IF tid IS NULL OR lid IS NULL THEN RAISE EXCEPTION 'Run creation failed'; END IF;
 BEGIN PERFORM record_interaction(b,'live','recommendation_click',gen_random_uuid(),p,NULL,tid); RAISE EXCEPTION 'Test run accepted in live'; EXCEPTION WHEN no_data_found THEN NULL; END;
 IF record_interaction(b,'live','recommendation_click',gen_random_uuid(),p,NULL,lid)->>'recorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Live feedback missing'; END IF;
 m:=live_recommendation_metrics(a);
 IF m->>'mode' IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'Wrong metrics mode'; END IF;
 UPDATE privacy_preferences SET personalization_enabled=false WHERE buyer_id=b;
 IF EXISTS(SELECT 1 FROM ml_live_interactions WHERE buyer_id=b) OR EXISTS(SELECT 1 FROM recommendation_runs WHERE buyer_id=b) THEN RAISE EXCEPTION 'Consent purge failed'; END IF;
 RAISE NOTICE 'PASS: live/test data, run, feedback and consent isolation (rollback only)';
END $$;
ROLLBACK;
