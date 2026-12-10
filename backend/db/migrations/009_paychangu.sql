-- Hosted checkout: no direct client-controlled payment confirmation.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=8) THEN RAISE EXCEPTION 'Migration 8 required'; END IF;
END $$;
INSERT INTO payment_methods(code,label,enabled,is_demo) VALUES('paychangu','PayChangu',true,false);
ALTER TABLE payments ADD COLUMN merchant_tag text, ADD COLUMN provider_mode text CHECK(provider_mode IN ('test','live')), ADD COLUMN checkout_url text;
ALTER TABLE payments ADD CONSTRAINT paychangu_binding CHECK(method_code <> 'paychangu' OR ((provider_reference IS NULL AND merchant_tag IS NULL AND provider_mode IS NULL AND checkout_url IS NULL) OR (provider_reference IS NOT NULL AND merchant_tag IS NOT NULL AND provider_mode IS NOT NULL)));
-- No cancellation/restocking while an external payment link might still accept funds.
CREATE FUNCTION guard_external_payment_cancel() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF OLD.method_code='paychangu' AND OLD.provider_reference IS NOT NULL AND OLD.status='pending' AND NEW.status IN ('cancelled','failed') THEN
  RAISE EXCEPTION 'External payment requires reconciliation before cancellation' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_external_payment_cancel BEFORE UPDATE OF status ON payments FOR EACH ROW EXECUTE FUNCTION guard_external_payment_cancel();
CREATE FUNCTION paychangu_json(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT jsonb_build_object('id',p.id,'orderId',p.order_id,'amount',p.amount::text,'currency',o.currency,'status',p.status,'txRef',p.provider_reference,'merchantTag',p.merchant_tag,'mode',p.provider_mode,'checkoutUrl',p.checkout_url) FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.id=p_id
$$;
CREATE FUNCTION paychangu_prepare(p_actor uuid,p_order uuid,p_merchant text,p_mode text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE p payments%ROWTYPE; fresh boolean:=false;
BEGIN
 IF NOT is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_merchant IS NULL OR p_merchant !~ '^[A-Za-z0-9_-]{1,80}$' OR p_mode IS NULL OR p_mode NOT IN ('test','live') THEN RAISE EXCEPTION 'Invalid merchant configuration' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM orders WHERE id=p_order AND buyer_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO p FROM payments WHERE order_id=p_order AND status IN ('pending','paid') FOR UPDATE;
 IF NOT FOUND OR p.method_code NOT IN ('demo','paychangu') OR (p.status='paid' AND p.method_code<>'paychangu') THEN RAISE EXCEPTION 'Order not payable' USING ERRCODE='23514'; END IF;
 IF p.status='pending' AND p.amount IS DISTINCT FROM (SELECT active_total FROM v_order_totals WHERE id=p_order) THEN RAISE EXCEPTION 'Order amount changed' USING ERRCODE='23514'; END IF;
 IF p.provider_reference IS NULL THEN
  IF p.status<>'pending' THEN RAISE EXCEPTION 'Order not payable' USING ERRCODE='23514'; END IF;
  UPDATE payments SET method_code='paychangu',provider_reference=gen_random_uuid()::text,merchant_tag=p_merchant,provider_mode=p_mode WHERE id=p.id RETURNING * INTO p;
  fresh:=true;
 ELSIF p.merchant_tag IS DISTINCT FROM p_merchant OR p.provider_mode IS DISTINCT FROM p_mode THEN RAISE EXCEPTION 'Merchant or mode changed' USING ERRCODE='23514'; END IF;
 RETURN paychangu_json(p.id)||jsonb_build_object('fresh',fresh);
END $$;
CREATE FUNCTION paychangu_read(p_actor uuid,p_role text,p_order uuid,p_ref text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE pid uuid;
BEGIN
 IF p_role='webhook' AND p_actor IS NULL AND p_order IS NULL AND p_ref IS NOT NULL THEN
  SELECT id INTO pid FROM payments WHERE method_code='paychangu' AND provider_reference=p_ref;
  IF NOT FOUND THEN RETURN NULL; END IF;
 ELSE
  IF p_role IS NULL OR p_role NOT IN ('buyer','admin') OR NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
  SELECT p.id INTO pid FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.method_code='paychangu' AND p.provider_reference IS NOT NULL AND p.status IN ('pending','paid') AND o.id=p_order AND (p_role='admin' OR o.buyer_id=p_actor);
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found' USING ERRCODE='P0002'; END IF;
 END IF;
 RETURN paychangu_json(pid);
END $$;
CREATE FUNCTION paychangu_save_link(p_ref text,p_merchant text,p_mode text,p_url text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE p payments%ROWTYPE;
BEGIN
 IF p_url IS NULL OR length(p_url)>2048 OR p_url !~ '^https://(test-checkout|checkout)\.paychangu\.com/' THEN RAISE EXCEPTION 'Invalid checkout URL' USING ERRCODE='22023'; END IF;
 UPDATE payments SET checkout_url=p_url WHERE method_code='paychangu' AND provider_reference=p_ref AND merchant_tag=p_merchant AND provider_mode=p_mode AND status IN ('pending','paid') AND (checkout_url IS NULL OR checkout_url=p_url) RETURNING * INTO p;
 IF NOT FOUND THEN RAISE EXCEPTION 'Payment link conflict' USING ERRCODE='23514'; END IF;
 RETURN paychangu_json(p.id);
END $$;
-- Trusted API service calls this ONLY after an authenticated provider verification.
CREATE FUNCTION paychangu_confirm(p_ref text,p_merchant text,p_mode text,p_amount numeric,p_currency text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE p payments%ROWTYPE; oid uuid; buyer uuid; r record;
BEGIN
 SELECT order_id INTO oid FROM payments WHERE method_code='paychangu' AND provider_reference=p_ref;
 SELECT buyer_id INTO buyer FROM orders WHERE id=oid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO p FROM payments WHERE method_code='paychangu' AND provider_reference=p_ref FOR UPDATE;
 IF p.merchant_tag IS DISTINCT FROM p_merchant OR p.provider_mode IS DISTINCT FROM p_mode OR p.amount IS DISTINCT FROM p_amount OR p_currency IS DISTINCT FROM 'MWK' THEN RAISE EXCEPTION 'Verification mismatch' USING ERRCODE='23514'; END IF;
 IF p.status='paid' THEN RETURN paychangu_json(p.id); END IF;
 IF p.status<>'pending' OR p.amount IS DISTINCT FROM (SELECT active_total FROM v_order_totals WHERE id=oid) THEN RAISE EXCEPTION 'Payment requires reconciliation' USING ERRCODE='23514'; END IF;
 UPDATE payments SET status='paid',paid_at=now() WHERE id=p.id;
 INSERT INTO payment_events(payment_id,event_key,event_type) VALUES(p.id,p_ref,'paychangu_verified');
 -- Sandbox payments must not influence real recommendations.
 IF p_mode='live' THEN
  FOR r IN SELECT DISTINCT i.product_id FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id WHERE g.order_id=oid AND g.status<>'cancelled' LOOP
   PERFORM shopping_event(buyer,r.product_id,'purchase');
  END LOOP;
 END IF;
 RETURN paychangu_json(p.id);
END $$;
REVOKE ALL ON FUNCTION guard_external_payment_cancel(),paychangu_json(uuid),paychangu_prepare(uuid,uuid,text,text),paychangu_read(uuid,text,uuid,text),paychangu_save_link(text,text,text,text),paychangu_confirm(text,text,text,numeric,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION paychangu_prepare(uuid,uuid,text,text),paychangu_read(uuid,text,uuid,text),paychangu_save_link(text,text,text,text),paychangu_confirm(text,text,text,numeric,text) TO marketplace_api;
-- Preserve existing checkout semantics, but select PayChangu for new orders.
CREATE OR REPLACE FUNCTION place_checkout(p_actor uuid,p_request uuid,p_address uuid,p_fulfillment text,p_lines jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE oid uuid; payload jsonb; previous jsonb; actual jsonb;
BEGIN
 PERFORM 1 FROM users WHERE id=p_actor AND status='active' FOR UPDATE;
 IF NOT FOUND OR NOT is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_address IS NULL OR p_fulfillment IS NULL OR p_fulfillment NOT IN ('delivery','collection') OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid checkout' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid checkout lines' USING ERRCODE='22023'; END IF;
 payload:=jsonb_build_object('addressId',p_address,'fulfillment',p_fulfillment,'lines',p_lines);
 SELECT o.id,r.payload INTO oid,previous FROM orders o LEFT JOIN checkout_requests r ON r.order_id=o.id WHERE o.buyer_id=p_actor AND o.request_key=p_request;
 IF FOUND THEN
  IF previous IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Request key already used' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('order',buyer_order_json(oid),'replayed',true);
 END IF;
 -- Original checkout locks cart, eligibility and stock, snapshots prices, and creates pending payment.
 -- Compare the actual immutable order lines with the buyer's quote before transaction commits.
 oid:=checkout(p_actor,p_request,p_address,'demo',p_fulfillment);
 SELECT jsonb_agg(jsonb_build_object('skuId',i.sku_id,'quantity',i.quantity,'unitPrice',i.unit_price::text) ORDER BY i.sku_id) INTO actual FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id WHERE g.order_id=oid;
 IF actual IS DISTINCT FROM p_lines THEN RAISE EXCEPTION 'Cart or price changed' USING ERRCODE='23514'; END IF;
 UPDATE payments SET method_code='paychangu' WHERE order_id=oid AND method_code='demo' AND status='pending';
 INSERT INTO checkout_requests(order_id,payload) VALUES(oid,payload);
 RETURN jsonb_build_object('order',buyer_order_json(oid),'replayed',false);
END $$;
INSERT INTO schema_migrations(version,description) VALUES(9,'PayChangu hosted checkout and verified payment reconciliation');
COMMIT;
