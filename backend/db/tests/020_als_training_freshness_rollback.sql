BEGIN;
DO $$ DECLARE actual text; expected text; BEGIN
 SELECT marketplace.recommendation_test_als_signature() INTO actual;
 WITH pairs AS (SELECT DISTINCT buyer_id,product_id FROM marketplace.ml_test_interactions WHERE event_type='view'),
 eligible AS (SELECT buyer_id FROM pairs GROUP BY buyer_id HAVING count(*)>=5),
 lines AS (SELECT p.buyer_id::text||'|'||p.product_id::text AS line FROM pairs p JOIN eligible e USING(buyer_id))
 SELECT encode(sha256(convert_to(coalesce(string_agg(line,E'\n' ORDER BY line COLLATE "C"),''),'UTF8')),'hex') INTO expected FROM lines;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'ALS signature mismatch'; END IF;
 IF NOT has_function_privilege('marketplace_api','marketplace.recommendation_test_als_signature()','EXECUTE') THEN RAISE EXCEPTION 'API lacks signature access'; END IF;
 IF has_function_privilege('marketplace_ml_reader','marketplace.recommendation_test_als_signature()','EXECUTE') THEN RAISE EXCEPTION 'Reader gained function access'; END IF;
 IF has_table_privilege('marketplace_api','marketplace.ml_test_interactions','SELECT') THEN RAISE EXCEPTION 'API gained raw training access'; END IF;
 RAISE NOTICE 'PASS: ALS signature and permissions verified';
END $$;
ROLLBACK;
