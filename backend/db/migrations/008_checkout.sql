BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=7) THEN RAISE EXCEPTION 'Migration 7 required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='marketplace_api' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Restricted API role required'; END IF;
END $$;
-- Keep temporary objects from shadowing trusted relations in the checkout call chain.
ALTER FUNCTION checkout(uuid,uuid,uuid,text,text) SET search_path=pg_catalog,marketplace,pg_temp;
ALTER FUNCTION cancel_seller_order(uuid,uuid,text) SET search_path=pg_catalog,marketplace,pg_temp;
ALTER FUNCTION is_active_role(uuid,text) SET search_path=pg_catalog,marketplace,pg_temp;
ALTER FUNCTION stock_audit() SET search_path=pg_catalog,marketplace,pg_temp;
ALTER FUNCTION status_audit() SET search_path=pg_catalog,marketplace,pg_temp;
ALTER FUNCTION lock_cart() SET search_path=pg_catalog,marketplace,pg_temp;
ALTER FUNCTION require_order_children() SET search_path=pg_catalog,marketplace,pg_temp;
-- Bind retries to the original address, method and quoted lines.
CREATE TABLE checkout_requests (
 order_id uuid PRIMARY KEY REFERENCES orders(id), payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object')
);
CREATE FUNCTION order_group_json(p_group uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT to_jsonb(g)||jsonb_build_object('subtotal',t.subtotal::text,'delivery_fee',t.delivery_fee::text,'total',t.total::text,
 'items',coalesce((SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('unit_price',i.unit_price::text,'line_total',i.line_total::text) ORDER BY i.id) FROM order_items i WHERE i.seller_order_id=g.id),'[]'::jsonb),
 'history',coalesce((SELECT jsonb_agg(jsonb_build_object('from_status',h.from_status,'to_status',h.to_status,'changed_at',h.changed_at,'reason',h.reason) ORDER BY h.changed_at,h.id) FROM order_status_history h WHERE h.seller_order_id=g.id),'[]'::jsonb))
 FROM seller_orders g JOIN v_seller_order_totals t ON t.id=g.id WHERE g.id=p_group
$$;
CREATE FUNCTION buyer_order_json(p_order uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT to_jsonb(t)||jsonb_build_object('reference',t.reference::text,'original_total',t.original_total::text,'active_total',t.active_total::text,
 'groups',coalesce((SELECT jsonb_agg(order_group_json(g.id) ORDER BY g.id) FROM seller_orders g WHERE g.order_id=t.id),'[]'::jsonb),
 'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'method',p.method_code,'amount',p.amount::text,'status',p.status,'created_at',p.created_at,'paid_at',p.paid_at) ORDER BY p.created_at,p.id) FROM payments p WHERE p.order_id=t.id),'[]'::jsonb))
 FROM v_order_totals t WHERE t.id=p_order
$$;
CREATE FUNCTION checkout_addresses(p_actor uuid,p_data jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE a addresses%ROWTYPE; k text;
BEGIN
 IF NOT is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_data IS NULL THEN RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at,x.id) FROM addresses x WHERE buyer_id=p_actor),'[]'::jsonb)); END IF;
 PERFORM 1 FROM users WHERE id=p_actor AND status='active' FOR UPDATE;
 IF NOT FOUND OR NOT is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_data)<>'object' THEN RAISE EXCEPTION 'Invalid address' USING ERRCODE='22023'; END IF;
 FOREACH k IN ARRAY ARRAY['recipient','phone','district','city_or_area','address_line'] LOOP
  IF jsonb_typeof(p_data->k) IS DISTINCT FROM 'string' OR length(btrim(p_data->>k)) NOT BETWEEN 1 AND 250 THEN RAISE EXCEPTION 'Invalid address' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_data) AS keys(key) WHERE key NOT IN ('recipient','phone','district','city_or_area','address_line','landmark')) OR length(coalesce(p_data->>'landmark',''))>250 THEN RAISE EXCEPTION 'Invalid address' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM addresses WHERE buyer_id=p_actor)>=20 THEN RAISE EXCEPTION 'Address limit' USING ERRCODE='23514'; END IF;
 INSERT INTO addresses(buyer_id,recipient,phone,district,city_or_area,address_line,landmark) VALUES(p_actor,p_data->>'recipient',p_data->>'phone',p_data->>'district',p_data->>'city_or_area',p_data->>'address_line',p_data->>'landmark') RETURNING * INTO a;
 RETURN to_jsonb(a);
END $$;
CREATE FUNCTION place_checkout(p_actor uuid,p_request uuid,p_address uuid,p_fulfillment text,p_lines jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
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
 INSERT INTO checkout_requests(order_id,payload) VALUES(oid,payload);
 RETURN jsonb_build_object('order',buyer_order_json(oid),'replayed',false);
END $$;
CREATE FUNCTION read_orders(p_actor uuid,p_role text,p_id uuid,p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('buyer','seller','admin') OR NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
 IF p_role='buyer' THEN
  IF p_id IS NOT NULL THEN SELECT buyer_order_json(id) INTO result FROM orders WHERE id=p_id AND buyer_id=p_actor;
  ELSE SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('reference',x.reference::text,'original_total',x.original_total::text,'active_total',x.active_total::text) ORDER BY x.placed_at DESC,x.id),'[]'::jsonb)) INTO result FROM (SELECT * FROM v_order_totals WHERE buyer_id=p_actor ORDER BY placed_at DESC,id LIMIT p_limit OFFSET p_offset) x; END IF;
 ELSE
  IF p_id IS NOT NULL THEN SELECT order_group_json(g.id) INTO result FROM seller_orders g JOIN seller_profiles s ON s.id=g.seller_id WHERE g.id=p_id AND (p_role='admin' OR s.user_id=p_actor);
  ELSE SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('subtotal',x.subtotal::text,'delivery_fee',x.delivery_fee::text,'total',x.total::text) ORDER BY x.placed_at DESC,x.id),'[]'::jsonb)) INTO result FROM (SELECT t.*,o.placed_at,o.reference::text FROM v_seller_order_totals t JOIN orders o ON o.id=t.order_id JOIN seller_profiles s ON s.id=t.seller_id WHERE p_role='admin' OR s.user_id=p_actor ORDER BY o.placed_at DESC,t.id LIMIT p_limit OFFSET p_offset) x; END IF;
 END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
 RETURN result;
END $$;
CREATE FUNCTION cancel_order_group(p_actor uuid,p_role text,p_group uuid,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('buyer','seller','admin') OR NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM seller_orders g JOIN orders o ON o.id=g.order_id JOIN seller_profiles s ON s.id=g.seller_id WHERE g.id=p_group AND (p_role='admin' OR (p_role='buyer' AND o.buyer_id=p_actor) OR (p_role='seller' AND s.user_id=p_actor))) THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
 PERFORM cancel_seller_order(p_actor,p_group,p_reason);
 RETURN order_group_json(p_group);
END $$;
REVOKE ALL ON checkout_requests FROM PUBLIC;
REVOKE ALL ON FUNCTION order_group_json(uuid),buyer_order_json(uuid),checkout_addresses(uuid,jsonb),place_checkout(uuid,uuid,uuid,text,jsonb),read_orders(uuid,text,uuid,integer,integer),cancel_order_group(uuid,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION checkout_addresses(uuid,jsonb),place_checkout(uuid,uuid,uuid,text,jsonb),read_orders(uuid,text,uuid,integer,integer),cancel_order_group(uuid,text,uuid,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(8,'Multi-vendor checkout, order snapshots, address and cancellation APIs');
COMMIT;
