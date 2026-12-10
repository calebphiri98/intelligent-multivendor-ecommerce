-- Consent-aware interaction collection. Existing unscoped events are not relabelled.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=14) THEN RAISE EXCEPTION 'Migration 14 required'; END IF; END $$;
ALTER TABLE user_interactions ADD COLUMN event_mode text CHECK(event_mode IN ('test','live')),
 ADD COLUMN client_event_id uuid;
ALTER TABLE recommendation_runs ADD COLUMN event_mode text CHECK(event_mode IN ('test','live'));
CREATE UNIQUE INDEX interaction_client_retry_idx ON user_interactions(buyer_id,event_mode,client_event_id) WHERE client_event_id IS NOT NULL;
CREATE INDEX interaction_client_rate_idx ON user_interactions(buyer_id,occurred_at DESC) WHERE client_event_id IS NOT NULL;
CREATE TABLE rating_signals (
 review_id uuid PRIMARY KEY REFERENCES product_reviews(id) ON DELETE CASCADE,
 buyer_id uuid NOT NULL REFERENCES buyer_profiles(user_id),
 product_id uuid NOT NULL REFERENCES products(id),
 rating smallint NOT NULL CHECK(rating BETWEEN 1 AND 5),
 event_mode text NOT NULL CHECK(event_mode IN ('test','live')),
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rating_signals_buyer_idx ON rating_signals(buyer_id,event_mode,occurred_at DESC);
CREATE TRIGGER rating_signal_consent BEFORE INSERT OR UPDATE ON rating_signals FOR EACH ROW EXECUTE FUNCTION require_consent();
CREATE OR REPLACE FUNCTION purge_on_optout() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog,pg_temp AS $$
BEGIN IF NOT NEW.personalization_enabled THEN
 DELETE FROM user_interactions WHERE buyer_id=NEW.buyer_id;
 DELETE FROM recommendation_runs WHERE buyer_id=NEW.buyer_id;
 DELETE FROM rating_signals WHERE buyer_id=NEW.buyer_id;
 END IF; RETURN NEW; END; $$;
-- The payment module invokes this helper for purchases only on verified live payments.
CREATE OR REPLACE FUNCTION shopping_event(p_buyer uuid,p_product uuid,p_event marketplace.interaction_kind) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 PERFORM 1 FROM marketplace.privacy_preferences WHERE buyer_id=p_buyer AND personalization_enabled FOR SHARE;
 IF FOUND THEN
  INSERT INTO marketplace.user_interactions(buyer_id,event_type,product_id,category_id,event_mode)
  SELECT p_buyer,p_event,id,category_id,CASE WHEN p_event='purchase' THEN 'live' END FROM marketplace.products WHERE id=p_product;
 END IF;
END $$;
CREATE FUNCTION capture_rating_signal() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE b uuid; prod uuid; oid uuid; gs fulfillment_state; m text; enabled boolean;
BEGIN
 SELECT o.buyer_id,i.product_id,o.id,g.status INTO b,prod,oid,gs FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id JOIN orders o ON o.id=g.order_id WHERE i.id=NEW.order_item_id;
 SELECT personalization_enabled INTO enabled FROM privacy_preferences WHERE buyer_id=b FOR SHARE;
 DELETE FROM rating_signals WHERE review_id=NEW.id;
 IF enabled IS TRUE AND NEW.status='published' AND gs='delivered' THEN
  SELECT CASE WHEN fulfilment_paid(oid,'live') AND NOT fulfilment_paid(oid,'test') THEN 'live' WHEN fulfilment_paid(oid,'test') AND NOT fulfilment_paid(oid,'live') THEN 'test' END INTO m;
  IF m IS NOT NULL THEN INSERT INTO rating_signals(review_id,buyer_id,product_id,rating,event_mode) VALUES(NEW.id,b,prod,NEW.rating,m); END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER capture_rating_signal AFTER INSERT OR UPDATE OF rating,status ON product_reviews FOR EACH ROW EXECUTE FUNCTION capture_rating_signal();
CREATE FUNCTION record_interaction(p_actor uuid,p_mode text,p_event text,p_request uuid,p_product uuid,p_category uuid,p_run uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE cat uuid; enabled boolean; previous user_interactions%ROWTYPE;
BEGIN
 IF NOT is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('test','live') OR p_event IS NULL OR p_event NOT IN ('view','search','recommendation_impression','recommendation_click') OR p_request IS NULL THEN RAISE EXCEPTION 'Invalid interaction' USING ERRCODE='22023'; END IF;
 IF (p_event='search' AND (p_category IS NULL OR p_product IS NOT NULL OR p_run IS NOT NULL)) OR
 (p_event='view' AND (p_product IS NULL OR p_category IS NOT NULL OR p_run IS NOT NULL)) OR
 (p_event IN ('recommendation_impression','recommendation_click') AND (p_product IS NULL OR p_category IS NOT NULL OR p_run IS NULL)) THEN RAISE EXCEPTION 'Invalid interaction references' USING ERRCODE='22023'; END IF;
 -- Serialize retries, rate checks and consent withdrawal for each buyer.
 SELECT personalization_enabled INTO enabled FROM privacy_preferences WHERE buyer_id=p_actor FOR UPDATE;
 IF enabled IS DISTINCT FROM true THEN RETURN jsonb_build_object('recorded',false,'reason','consent_disabled'); END IF;
 SELECT * INTO previous FROM user_interactions WHERE buyer_id=p_actor AND event_mode=p_mode AND client_event_id=p_request;
 IF FOUND THEN
  IF previous.event_type::text IS DISTINCT FROM p_event OR previous.product_id IS DISTINCT FROM p_product OR previous.run_id IS DISTINCT FROM p_run OR (p_event='search' AND previous.category_id IS DISTINCT FROM p_category) THEN RAISE EXCEPTION 'Event ID conflict' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('recorded',false,'reason','duplicate');
 END IF;
 IF (SELECT count(*) FROM user_interactions WHERE buyer_id=p_actor AND client_event_id IS NOT NULL AND occurred_at>=now()-interval '1 minute')>=120 OR (SELECT count(*) FROM user_interactions WHERE buyer_id=p_actor AND client_event_id IS NOT NULL AND occurred_at>=now()-interval '24 hours')>=2000 THEN RETURN jsonb_build_object('recorded',false,'reason','rate_limited'); END IF;
 IF p_event='search' THEN
  SELECT id INTO cat FROM categories WHERE id=p_category AND active;
 ELSE
  SELECT category_id INTO cat FROM public_catalogue_products WHERE id=p_product;
 END IF;
 IF cat IS NULL THEN RAISE EXCEPTION 'Interaction target unavailable' USING ERRCODE='P0002'; END IF;
 IF p_run IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM recommendation_runs r JOIN recommendation_items i ON i.run_id=r.id WHERE r.id=p_run AND r.buyer_id=p_actor AND r.event_mode=p_mode AND i.product_id=p_product AND r.created_at>=now()-interval '7 days' AND r.created_at<=now()) THEN RAISE EXCEPTION 'Interaction target unavailable' USING ERRCODE='P0002'; END IF;
  IF EXISTS(SELECT 1 FROM user_interactions WHERE buyer_id=p_actor AND event_mode=p_mode AND run_id=p_run AND product_id=p_product AND event_type::text=p_event) THEN RETURN jsonb_build_object('recorded',false,'reason','duplicate'); END IF;
 END IF;
 INSERT INTO user_interactions(buyer_id,event_type,product_id,category_id,run_id,event_mode,client_event_id)
 VALUES(p_actor,p_event::interaction_kind,p_product,cat,p_run,p_mode,p_request);
 RETURN jsonb_build_object('recorded',true);
END $$;
-- No raw table access, public execution or separate client rating write endpoint.
REVOKE ALL ON rating_signals FROM PUBLIC,marketplace_api;
REVOKE ALL ON FUNCTION capture_rating_signal(),record_interaction(uuid,text,text,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_interaction(uuid,text,text,uuid,uuid,uuid,uuid) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(15,'Consent-aware mode-scoped behavioural events and published rating signals');
COMMIT;
