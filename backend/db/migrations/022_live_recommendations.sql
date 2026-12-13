-- Independent live AI data surface. Does not enable live payments or provision a live reader.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog,pg_temp;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM marketplace.schema_migrations WHERE version=21) THEN RAISE EXCEPTION 'Migration 21 required'; END IF;
END $$;
CREATE VIEW ml_live_catalogue WITH (security_barrier=true) AS
 SELECT p.id AS product_id,p.category_id,c.name AS category_name,p.name,p.brand,p.description,
        (p.available_stock>0) AS in_stock
 FROM public_catalogue_products p JOIN categories c ON c.id=p.category_id;
CREATE VIEW ml_live_interactions WITH (security_barrier=true) AS
 SELECT i.id AS event_id,i.buyer_id,i.event_type::text AS event_type,i.product_id,i.category_id,i.occurred_at
 FROM user_interactions i JOIN privacy_preferences pp ON pp.buyer_id=i.buyer_id AND pp.personalization_enabled
 JOIN users u ON u.id=i.buyer_id AND u.status='active'
 JOIN user_roles ur ON ur.user_id=u.id AND ur.role_code='buyer'
 LEFT JOIN ml_live_catalogue p ON p.product_id=i.product_id
 LEFT JOIN categories c ON c.id=i.category_id AND c.active
 WHERE i.event_mode='live' AND i.occurred_at<=now()
 AND ((i.event_type='view' AND p.product_id IS NOT NULL)
 OR (i.event_type='search' AND i.product_id IS NULL AND c.id IS NOT NULL));
CREATE VIEW ml_live_ratings WITH (security_barrier=true) AS
 SELECT r.buyer_id,r.product_id,r.rating,r.occurred_at
 FROM rating_signals r JOIN privacy_preferences pp ON pp.buyer_id=r.buyer_id AND pp.personalization_enabled
 JOIN users u ON u.id=r.buyer_id AND u.status='active'
 JOIN user_roles ur ON ur.user_id=u.id AND ur.role_code='buyer'
 JOIN ml_live_catalogue p ON p.product_id=r.product_id
 WHERE r.event_mode='live' AND r.occurred_at<=now();
REVOKE ALL ON ml_live_catalogue,ml_live_interactions,ml_live_ratings FROM PUBLIC,marketplace_api;

CREATE FUNCTION marketplace.recommendation_live_interests(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM marketplace.privacy_preferences WHERE buyer_id=p_actor AND personalization_enabled) THEN
  RETURN jsonb_build_object('enabled',false,'events','[]'::jsonb);
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.occurred_at DESC,e.event_id),'[]'::jsonb) INTO result
 FROM (SELECT event_id,event_type,product_id,category_id,occurred_at FROM marketplace.ml_live_interactions WHERE buyer_id=p_actor ORDER BY occurred_at DESC,event_id LIMIT 200) e;
 RETURN jsonb_build_object('enabled',true,'events',result);
END $$;
REVOKE ALL ON FUNCTION marketplace.recommendation_live_interests(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.recommendation_live_interests(uuid) TO marketplace_api;

-- Only a digest of eligible distinct pairs is disclosed. No buyer rows or raw grants.
CREATE FUNCTION marketplace.recommendation_live_als_signature() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
 WITH pairs AS MATERIALIZED (
   SELECT DISTINCT buyer_id,product_id FROM marketplace.ml_live_interactions WHERE event_type='view' LIMIT 100001
 ), eligible AS (
   SELECT buyer_id FROM pairs GROUP BY buyer_id HAVING count(*)>=5
 ), selected AS (
   SELECT p.buyer_id::text || '|' || p.product_id::text AS line FROM pairs p JOIN eligible e USING(buyer_id)
 )
 SELECT CASE WHEN (SELECT count(*) FROM pairs)>100000 THEN NULL ELSE
   encode(sha256(convert_to(coalesce(string_agg(line,E'\n' ORDER BY line COLLATE "C"),''),'UTF8')),'hex') END FROM selected;
$$;
REVOKE ALL ON FUNCTION marketplace.recommendation_live_als_signature() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.recommendation_live_als_signature() TO marketplace_api;

CREATE FUNCTION marketplace.register_live_recommendation(p_actor uuid,p_algorithm text,p_version text,p_items jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE enabled boolean; rid uuid; n integer;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_algorithm IS NULL OR p_algorithm NOT IN ('content','hybrid','collaborative') OR p_version IS NULL OR p_version !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid recommendation' USING ERRCODE='22023'; END IF;
 n:=jsonb_array_length(p_items);
 IF n NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'Invalid recommendation size' USING ERRCODE='22023'; END IF;
 SELECT personalization_enabled INTO enabled FROM privacy_preferences WHERE buyer_id=p_actor FOR UPDATE;
 IF enabled IS DISTINCT FROM true THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM recommendation_runs WHERE buyer_id=p_actor AND event_mode='live' AND created_at>=now()-interval '1 minute')>=30 OR (SELECT count(*) FROM recommendation_runs WHERE buyer_id=p_actor AND event_mode='live' AND created_at>=now()-interval '24 hours')>=500 THEN RETURN NULL; END IF;
 IF (SELECT count(DISTINCT (x->>'product_id')::uuid) FROM jsonb_array_elements(p_items) x JOIN public_catalogue_products v ON v.id=(x->>'product_id')::uuid AND v.available_stock>0 WHERE (x->>'score')::numeric BETWEEN 0 AND 1.000001)=n THEN
  INSERT INTO recommendation_runs(buyer_id,algorithm,model_version,event_mode) VALUES(p_actor,p_algorithm,p_version,'live') RETURNING id INTO rid;
  INSERT INTO recommendation_items(run_id,product_id,rank,score)
  SELECT rid,(x->>'product_id')::uuid,ordinal::integer, (x->>'score')::numeric FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(x,ordinal);
  RETURN rid;
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION marketplace.live_recommendation_metrics(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 WITH runs AS MATERIALIZED (
  SELECT r.id,r.algorithm FROM recommendation_runs r JOIN privacy_preferences pp ON pp.buyer_id=r.buyer_id AND pp.personalization_enabled
  WHERE r.event_mode='live' AND r.created_at>=now()-interval '30 days' AND r.created_at<=now() AND marketplace.is_active_role(r.buyer_id,'buyer')
 ), feedback AS (
  SELECT i.run_id,i.product_id,bool_or(i.event_type='recommendation_impression') AS seen,bool_or(i.event_type='recommendation_click') AS clicked
  FROM user_interactions i JOIN runs r ON r.id=i.run_id WHERE i.event_mode='live' AND i.event_type IN ('recommendation_impression','recommendation_click') GROUP BY i.run_id,i.product_id
 ), counts AS (
  SELECT r.algorithm,count(DISTINCT r.id) AS runs,count(*) AS recommended_items,count(*) FILTER(WHERE f.seen) AS impressions,count(*) FILTER(WHERE f.clicked) AS clicks,count(*) FILTER(WHERE f.seen AND f.clicked) AS matched_clicks
  FROM runs r JOIN recommendation_items ri ON ri.run_id=r.id LEFT JOIN feedback f ON f.run_id=ri.run_id AND f.product_id=ri.product_id GROUP BY r.algorithm
 ) SELECT jsonb_build_object('mode','live','windowDays',30,'items',coalesce(jsonb_agg(to_jsonb(counts) ORDER BY algorithm),'[]'::jsonb)) INTO result FROM counts;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION marketplace.register_live_recommendation(uuid,text,text,jsonb),marketplace.live_recommendation_metrics(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.register_live_recommendation(uuid,text,text,jsonb),marketplace.live_recommendation_metrics(uuid) TO marketplace_api;

INSERT INTO marketplace.schema_migrations(version,description) VALUES(22,'Separate live recommendation views, consent guards and metrics');
COMMIT;
