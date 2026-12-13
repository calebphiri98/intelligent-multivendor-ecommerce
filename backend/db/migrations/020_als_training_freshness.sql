BEGIN;
SET LOCAL search_path=pg_catalog,marketplace,pg_temp;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM marketplace.schema_migrations WHERE version=19) THEN RAISE EXCEPTION 'Migration 19 required'; END IF;
END $$;
-- Only a digest of eligible distinct pairs is disclosed. No buyer rows or raw grants.
CREATE FUNCTION marketplace.recommendation_test_als_signature() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
 WITH pairs AS MATERIALIZED (
   SELECT DISTINCT buyer_id,product_id FROM marketplace.ml_test_interactions WHERE event_type='view' LIMIT 100001
 ), eligible AS (
   SELECT buyer_id FROM pairs GROUP BY buyer_id HAVING count(*)>=5
 ), selected AS (
   SELECT p.buyer_id::text || '|' || p.product_id::text AS line FROM pairs p JOIN eligible e USING(buyer_id)
 )
 SELECT CASE WHEN (SELECT count(*) FROM pairs)>100000 THEN NULL ELSE
   encode(sha256(convert_to(coalesce(string_agg(line,E'\n' ORDER BY line COLLATE "C"),''),'UTF8')),'hex') END FROM selected;
$$;
REVOKE ALL ON FUNCTION marketplace.recommendation_test_als_signature() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.recommendation_test_als_signature() TO marketplace_api;
INSERT INTO marketplace.schema_migrations(version,description) VALUES(20,'Development collaborative model freshness and consent guard');
COMMIT;
