BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=26) THEN RAISE EXCEPTION 'Migration 26 required'; END IF;
END $$;
CREATE OR REPLACE FUNCTION seller_order_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Seller order cannot be deleted'; END IF;
 IF TG_OP='INSERT' THEN IF NEW.status<>'pending' THEN RAISE EXCEPTION 'New seller order must be pending'; END IF; RETURN NEW; END IF;
 IF (to_jsonb(NEW)-'status'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at') THEN RAISE EXCEPTION 'Seller order snapshot is immutable'; END IF;
 -- Direct forward status selections are only made by the audited administrator
 -- fulfilment operation, not by arbitrary seller/buyer requests.
 IF NEW.status<>OLD.status AND current_setting('marketplace.admin_status_selection',true)='yes'
 AND is_active_role(nullif(current_setting('marketplace.actor_id',true),'')::uuid,'admin')
 AND OLD.status NOT IN ('cancelled','delivered') AND NEW.status NOT IN ('pending','cancelled')
 AND NEW.status>OLD.status AND (NEW.status<>'dispatched' OR NEW.fulfillment_method='delivery') THEN
  RETURN NEW;
 END IF;
 IF NEW.status<>OLD.status AND NOT (
 (OLD.status='pending' AND NEW.status IN ('confirmed','cancelled')) OR
 (OLD.status='confirmed' AND NEW.status IN ('processing','cancelled')) OR
 (OLD.status='processing' AND NEW.status IN ('ready','dispatched')) OR
 (OLD.status='ready' AND NEW.status IN ('dispatched','delivered')) OR
 (OLD.status='dispatched' AND NEW.status='delivered')) THEN RAISE EXCEPTION 'Invalid fulfillment transition'; END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION change_fulfilment(p_actor uuid,p_role text,p_group uuid,p_mode text,p_expected text,p_next text,p_reason text,p_carrier text,p_tracking text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE g seller_orders%ROWTYPE; oid uuid; buyer uuid; s seller_profiles%ROWTYPE; reason_text text;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('buyer','seller','admin') OR NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('test','live') OR p_expected IS NULL OR p_expected NOT IN ('pending','confirmed','processing','ready','dispatched') OR p_next IS NULL OR p_next NOT IN ('confirmed','processing','ready','dispatched','delivered') THEN RAISE EXCEPTION 'Invalid transition' USING ERRCODE='22023'; END IF;
 IF (p_reason IS NOT NULL AND length(btrim(p_reason)) NOT BETWEEN 1 AND 500) OR (p_role='admin' AND p_reason IS NULL) THEN RAISE EXCEPTION 'Invalid reason' USING ERRCODE='22023'; END IF;
 IF p_next='dispatched' THEN
  IF p_carrier IS NULL OR length(btrim(p_carrier)) NOT BETWEEN 1 AND 120 OR (p_tracking IS NOT NULL AND length(btrim(p_tracking)) NOT BETWEEN 1 AND 120) THEN RAISE EXCEPTION 'Invalid shipment details' USING ERRCODE='22023'; END IF;
 ELSIF p_carrier IS NOT NULL OR p_tracking IS NOT NULL THEN RAISE EXCEPTION 'Shipment details only on dispatch' USING ERRCODE='22023'; END IF;
 IF p_role='buyer' AND p_next<>'delivered' OR p_role='seller' AND p_next='delivered' THEN RAISE EXCEPTION 'Role cannot perform transition' USING ERRCODE='42501'; END IF;
 SELECT order_id INTO oid FROM seller_orders WHERE id=p_group;
 SELECT buyer_id INTO buyer FROM orders WHERE id=oid FOR UPDATE;
 SELECT * INTO g FROM seller_orders WHERE id=p_group FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order group not found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO s FROM seller_profiles WHERE id=g.seller_id FOR UPDATE;
 IF (p_role='buyer' AND buyer IS DISTINCT FROM p_actor) OR (p_role='seller' AND s.user_id IS DISTINCT FROM p_actor) THEN RAISE EXCEPTION 'Order group not found' USING ERRCODE='P0002'; END IF;
 IF p_role='seller' AND s.status<>'approved' THEN RAISE EXCEPTION 'Seller not approved' USING ERRCODE='42501'; END IF;
 IF NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF g.status::text IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Order status changed' USING ERRCODE='23514'; END IF;
 IF NOT fulfilment_paid(oid,p_mode) THEN RAISE EXCEPTION 'Verified payment required' USING ERRCODE='23514'; END IF;
 IF NOT ((p_role='admin' AND g.status NOT IN ('delivered','cancelled') AND p_next::fulfillment_state>g.status AND (p_next<>'dispatched' OR g.fulfillment_method='delivery')) OR (g.status='pending' AND p_next='confirmed') OR (g.status='confirmed' AND p_next='processing') OR (g.status='processing' AND p_next='ready') OR (g.status='ready' AND p_next='dispatched' AND g.fulfillment_method='delivery') OR (g.status='dispatched' AND p_next='delivered' AND g.fulfillment_method='delivery') OR (g.status='ready' AND p_next='delivered' AND g.fulfillment_method='collection')) THEN RAISE EXCEPTION 'Invalid fulfilment transition' USING ERRCODE='23514'; END IF;
 reason_text:=coalesce(btrim(p_reason),CASE WHEN p_role='buyer' THEN 'Buyer confirmed receipt' ELSE 'Seller updated fulfilment' END);
 IF p_next='dispatched' THEN
  INSERT INTO shipments(seller_order_id,carrier,tracking_reference,dispatched_at) VALUES(g.id,btrim(p_carrier),btrim(p_tracking),now());
 ELSIF p_next='delivered' AND g.fulfillment_method='delivery' THEN
  UPDATE shipments SET delivered_at=now() WHERE seller_order_id=g.id AND dispatched_at IS NOT NULL AND delivered_at IS NULL;
  -- Administrator may confirm actual receipt when no dispatch was recorded.
  -- Do not invent a carrier, dispatch record or dispatch timestamp.
  IF NOT FOUND AND NOT (p_role='admin' AND g.status<>'dispatched' AND NOT EXISTS(SELECT 1 FROM shipments WHERE seller_order_id=g.id)) THEN RAISE EXCEPTION 'Shipment not found or already delivered' USING ERRCODE='23514'; END IF;
 END IF;
 PERFORM set_config('marketplace.actor_id',p_actor::text,true);
 PERFORM set_config('marketplace.status_reason',reason_text,true);
 PERFORM set_config('marketplace.admin_status_selection',CASE WHEN p_role='admin' THEN 'yes' ELSE '' END,true);
 UPDATE seller_orders SET status=p_next::fulfillment_state,updated_at=now() WHERE id=g.id;
 PERFORM set_config('marketplace.admin_status_selection','',true);
 PERFORM set_config('marketplace.actor_id','',true);
 PERFORM set_config('marketplace.status_reason','',true);
 RETURN fulfilment_json(g.id,p_mode);
END $$;
REVOKE ALL ON FUNCTION change_fulfilment(uuid,text,uuid,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION change_fulfilment(uuid,text,uuid,text,text,text,text,text,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(27,'Administrator direct forward order status selection with verified payment and audit');
COMMIT;
