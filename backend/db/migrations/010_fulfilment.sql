-- Verified PayChangu orders only. All changes are transactional.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=9) THEN RAISE EXCEPTION 'Migration 9 required'; END IF;
END $$;
ALTER FUNCTION advance_seller_order(uuid,uuid,fulfillment_state,text) SET search_path=pg_catalog,marketplace,pg_temp;
-- Never expose the older generic transition helper as an API entry point.
REVOKE EXECUTE ON FUNCTION advance_seller_order(uuid,uuid,fulfillment_state,text) FROM PUBLIC,marketplace_api;
CREATE FUNCTION fulfilment_paid(p_order uuid,p_mode text) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM payments p JOIN v_order_totals t ON t.id=p.order_id
 WHERE p.order_id=p_order AND p.method_code='paychangu' AND p.status='paid' AND p.provider_mode=p_mode
 AND p.amount=t.active_total AND p.paid_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM payment_events e WHERE e.payment_id=p.id AND e.event_type='paychangu_verified' AND e.event_key=p.provider_reference));
$$;
CREATE FUNCTION fulfilment_json(p_group uuid,p_mode text) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT order_group_json(g.id)||jsonb_build_object('shipment',(SELECT jsonb_build_object('carrier',s.carrier,'tracking_reference',s.tracking_reference,'dispatched_at',s.dispatched_at,'delivered_at',s.delivered_at) FROM shipments s WHERE s.seller_order_id=g.id),'payment_eligible',fulfilment_paid(g.order_id,p_mode)) FROM seller_orders g WHERE g.id=p_group;
$$;
CREATE FUNCTION read_fulfilment(p_actor uuid,p_role text,p_group uuid,p_mode text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('buyer','seller','admin') OR NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('test','live') THEN RAISE EXCEPTION 'Invalid mode' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM seller_orders g JOIN orders o ON o.id=g.order_id JOIN seller_profiles s ON s.id=g.seller_id WHERE g.id=p_group AND (p_role='admin' OR (p_role='buyer' AND o.buyer_id=p_actor) OR (p_role='seller' AND s.user_id=p_actor))) THEN RAISE EXCEPTION 'Order group not found' USING ERRCODE='P0002'; END IF;
 RETURN fulfilment_json(p_group,p_mode);
END $$;
CREATE FUNCTION change_fulfilment(p_actor uuid,p_role text,p_group uuid,p_mode text,p_expected text,p_next text,p_reason text,p_carrier text,p_tracking text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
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
 IF NOT ((g.status='pending' AND p_next='confirmed') OR (g.status='confirmed' AND p_next='processing') OR (g.status='processing' AND p_next='ready') OR (g.status='ready' AND p_next='dispatched' AND g.fulfillment_method='delivery') OR (g.status='dispatched' AND p_next='delivered' AND g.fulfillment_method='delivery') OR (g.status='ready' AND p_next='delivered' AND g.fulfillment_method='collection')) THEN RAISE EXCEPTION 'Invalid fulfilment transition' USING ERRCODE='23514'; END IF;
 reason_text:=coalesce(btrim(p_reason),CASE WHEN p_role='buyer' THEN 'Buyer confirmed receipt' ELSE 'Seller updated fulfilment' END);
 IF p_next='dispatched' THEN
  INSERT INTO shipments(seller_order_id,carrier,tracking_reference,dispatched_at) VALUES(g.id,btrim(p_carrier),btrim(p_tracking),now());
 ELSIF p_next='delivered' AND g.fulfillment_method='delivery' THEN
  UPDATE shipments SET delivered_at=now() WHERE seller_order_id=g.id AND dispatched_at IS NOT NULL AND delivered_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shipment not found or already delivered' USING ERRCODE='23514'; END IF;
 END IF;
 PERFORM set_config('marketplace.actor_id',p_actor::text,true);
 PERFORM set_config('marketplace.status_reason',reason_text,true);
 UPDATE seller_orders SET status=p_next::fulfillment_state WHERE id=g.id;
 PERFORM set_config('marketplace.actor_id','',true);
 PERFORM set_config('marketplace.status_reason','',true);
 RETURN fulfilment_json(g.id,p_mode);
END $$;
REVOKE ALL ON FUNCTION fulfilment_paid(uuid,text),fulfilment_json(uuid,text),read_fulfilment(uuid,text,uuid,text),change_fulfilment(uuid,text,uuid,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION read_fulfilment(uuid,text,uuid,text),change_fulfilment(uuid,text,uuid,text,text,text,text,text,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(10,'Verified payment-gated seller fulfilment and delivery confirmation');
COMMIT;
