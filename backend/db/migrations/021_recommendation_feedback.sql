BEGIN;
SET LOCAL search_path=pg_catalog,marketplace,pg_temp;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM marketplace.schema_migrations WHERE version=20) THEN RAISE EXCEPTION 'Migration 20 required'; END IF;
END $$;
CREATE FUNCTION marketplace.register_test_recommendation(p_actor uuid,p_algorithm text,p_version text,p_items jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE enabled boolean; rid uuid; n integer;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_algorithm IS NULL OR p_algorithm NOT IN ('content','hybrid','collaborative') OR p_version IS NULL OR p_version !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid recommendation' USING ERRCODE='22023'; END IF;
 n:=jsonb_array_length(p_items);
 IF n NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'Invalid recommendation size' USING ERRCODE='22023'; END IF;
 SELECT personalization_enabled INTO enabled FROM privacy_preferences WHERE buyer_id=p_actor FOR UPDATE;
 IF enabled IS DISTINCT FROM true THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM recommendation_runs WHERE buyer_id=p_actor AND event_mode='test' AND created_at>=now()-interval '1 minute')>=30 OR (SELECT count(*) FROM recommendation_runs WHERE buyer_id=p_actor AND event_mode='test' AND created_at>=now()-interval '24 hours')>=500 THEN RETURN NULL; END IF;
 IF (SELECT count(DISTINCT (x->>'product_id')::uuid) FROM jsonb_array_elements(p_items) x JOIN public_catalogue_products v ON v.id=(x->>'product_id')::uuid AND v.available_stock>0 WHERE (x->>'score')::numeric BETWEEN 0 AND 1.000001)=n THEN
  INSERT INTO recommendation_runs(buyer_id,algorithm,model_version,event_mode) VALUES(p_actor,p_algorithm,p_version,'test') RETURNING id INTO rid;
  INSERT INTO recommendation_items(run_id,product_id,rank,score)
  SELECT rid,(x->>'product_id')::uuid,ordinal::integer, (x->>'score')::numeric FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(x,ordinal);
  RETURN rid;
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION marketplace.test_recommendation_metrics(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 WITH runs AS MATERIALIZED (
  SELECT r.id,r.algorithm FROM recommendation_runs r JOIN privacy_preferences pp ON pp.buyer_id=r.buyer_id AND pp.personalization_enabled
  WHERE r.event_mode='test' AND r.created_at>=now()-interval '30 days' AND r.created_at<=now() AND marketplace.is_active_role(r.buyer_id,'buyer')
 ), feedback AS (
  SELECT i.run_id,i.product_id,bool_or(i.event_type='recommendation_impression') AS seen,bool_or(i.event_type='recommendation_click') AS clicked
  FROM user_interactions i JOIN runs r ON r.id=i.run_id WHERE i.event_mode='test' AND i.event_type IN ('recommendation_impression','recommendation_click') GROUP BY i.run_id,i.product_id
 ), counts AS (
  SELECT r.algorithm,count(DISTINCT r.id) AS runs,count(*) AS recommended_items,count(*) FILTER(WHERE f.seen) AS impressions,count(*) FILTER(WHERE f.clicked) AS clicks,count(*) FILTER(WHERE f.seen AND f.clicked) AS matched_clicks
  FROM runs r JOIN recommendation_items ri ON ri.run_id=r.id LEFT JOIN feedback f ON f.run_id=ri.run_id AND f.product_id=ri.product_id GROUP BY r.algorithm
 ) SELECT jsonb_build_object('mode','test','windowDays',30,'items',coalesce(jsonb_agg(to_jsonb(counts) ORDER BY algorithm),'[]'::jsonb)) INTO result FROM counts;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION marketplace.register_test_recommendation(uuid,text,text,jsonb),marketplace.test_recommendation_metrics(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.register_test_recommendation(uuid,text,text,jsonb),marketplace.test_recommendation_metrics(uuid) TO marketplace_api;
INSERT INTO marketplace.schema_migrations(version,description) VALUES(21,'Consent-scoped recommendation runs and aggregate feedback metrics');
COMMIT;
