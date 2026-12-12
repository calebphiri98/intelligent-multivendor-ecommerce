-- Development-only scoped buyer interest reader. No raw table grants.
BEGIN;
SET LOCAL search_path=pg_catalog,marketplace,pg_temp;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM marketplace.schema_migrations WHERE version=18) THEN RAISE EXCEPTION 'Migration 18 required'; END IF;
END $$;
CREATE FUNCTION marketplace.recommendation_test_interests(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM marketplace.privacy_preferences WHERE buyer_id=p_actor AND personalization_enabled) THEN
  RETURN jsonb_build_object('enabled',false,'events','[]'::jsonb);
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.occurred_at DESC,e.event_id),'[]'::jsonb) INTO result
 FROM (SELECT event_id,event_type,product_id,category_id,occurred_at FROM marketplace.ml_test_interactions WHERE buyer_id=p_actor ORDER BY occurred_at DESC,event_id LIMIT 200) e;
 RETURN jsonb_build_object('enabled',true,'events',result);
END $$;
REVOKE ALL ON FUNCTION marketplace.recommendation_test_interests(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.recommendation_test_interests(uuid) TO marketplace_api;
INSERT INTO marketplace.schema_migrations(version,description) VALUES(19,'Scoped development buyer interests for marketplace recommendations');
COMMIT;
