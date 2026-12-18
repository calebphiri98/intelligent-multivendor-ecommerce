BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=25) THEN RAISE EXCEPTION 'Migration 25 required'; END IF;
END $$;
-- Logical removal only: order, payment, stock and seller records remain intact.
CREATE TABLE buyer_hidden_orders (
 order_id uuid PRIMARY KEY, buyer_id uuid NOT NULL, hidden_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(order_id,buyer_id) REFERENCES orders(id,buyer_id)
);
REVOKE ALL ON buyer_hidden_orders FROM PUBLIC,marketplace_api;
CREATE FUNCTION buyer_order_options(p_order uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 WITH safety AS (
 SELECT EXISTS(SELECT 1 FROM seller_orders WHERE order_id=p_order) AS has_groups,
 NOT EXISTS(SELECT 1 FROM seller_orders WHERE order_id=p_order AND status<>'pending') AS all_pending,
 NOT EXISTS(SELECT 1 FROM seller_orders WHERE order_id=p_order AND status NOT IN ('pending','cancelled')) AS cancellable,
 EXISTS(SELECT 1 FROM seller_orders WHERE order_id=p_order AND status='pending') AS has_pending,
 NOT EXISTS(SELECT 1 FROM payments WHERE order_id=p_order AND (provider_reference IS NOT NULL OR status IN ('paid','partially_refunded','refunded'))) AS unpaid,
 NOT EXISTS(SELECT 1 FROM buyer_hidden_orders WHERE order_id=p_order) AS visible
 )
 SELECT jsonb_build_object('canEdit',has_groups AND all_pending AND unpaid AND visible,
 'canCancel',has_groups AND cancellable AND has_pending AND unpaid AND visible,
 'canDelete',has_groups AND cancellable AND unpaid AND visible) FROM safety
$$;
CREATE OR REPLACE FUNCTION buyer_order_json(p_order uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT to_jsonb(t)||jsonb_build_object('reference',t.reference::text,'original_total',t.original_total::text,'active_total',t.active_total::text,
 'management',buyer_order_options(t.id),
 'groups',coalesce((SELECT jsonb_agg(order_group_json(g.id) ORDER BY g.id) FROM seller_orders g WHERE g.order_id=t.id),'[]'::jsonb),
 'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'method',p.method_code,'amount',p.amount::text,'status',p.status,'created_at',p.created_at,'paid_at',p.paid_at) ORDER BY p.created_at,p.id) FROM payments p WHERE p.order_id=t.id),'[]'::jsonb))
 FROM v_order_totals t WHERE t.id=p_order
$$;
CREATE OR REPLACE FUNCTION read_orders(p_actor uuid,p_role text,p_id uuid,p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('buyer','seller','admin') OR NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
 IF p_role='buyer' THEN
  IF p_id IS NOT NULL THEN SELECT buyer_order_json(id) INTO result FROM orders WHERE id=p_id AND buyer_id=p_actor AND NOT EXISTS(SELECT 1 FROM buyer_hidden_orders h WHERE h.order_id=orders.id AND h.buyer_id=p_actor);
  ELSE SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('reference',x.reference::text,'original_total',x.original_total::text,'active_total',x.active_total::text) ORDER BY x.placed_at DESC,x.id),'[]'::jsonb)) INTO result FROM (SELECT * FROM v_order_totals WHERE buyer_id=p_actor AND NOT EXISTS(SELECT 1 FROM buyer_hidden_orders h WHERE h.order_id=v_order_totals.id AND h.buyer_id=p_actor) ORDER BY placed_at DESC,id LIMIT p_limit OFFSET p_offset) x; END IF;
 ELSE
  IF p_id IS NOT NULL THEN SELECT order_group_json(g.id) INTO result FROM seller_orders g JOIN seller_profiles s ON s.id=g.seller_id WHERE g.id=p_id AND (p_role='admin' OR s.user_id=p_actor);
  ELSE SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('subtotal',x.subtotal::text,'delivery_fee',x.delivery_fee::text,'total',x.total::text) ORDER BY x.placed_at DESC,x.id),'[]'::jsonb)) INTO result FROM (SELECT t.*,o.placed_at,o.reference::text FROM v_seller_order_totals t JOIN orders o ON o.id=t.order_id JOIN seller_profiles s ON s.id=t.seller_id WHERE p_role='admin' OR s.user_id=p_actor ORDER BY o.placed_at DESC,t.id LIMIT p_limit OFFSET p_offset) x; END IF;
 END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
 RETURN result;
END $$;

CREATE FUNCTION manage_buyer_order(p_actor uuid,p_order uuid,p_action text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE opts jsonb; grp record;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('edit','cancel','delete') THEN RAISE EXCEPTION 'Invalid order operation' USING ERRCODE='22023'; END IF;
 -- Same lock order as checkout/cart; payment initiation also locks orders.
 PERFORM 1 FROM users WHERE id=p_actor AND status='active' FOR UPDATE;
 IF NOT FOUND OR NOT is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_action='edit' THEN
  PERFORM 1 FROM carts WHERE buyer_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cart missing' USING ERRCODE='P0002'; END IF;
 END IF;
 PERFORM 1 FROM orders WHERE id=p_order AND buyer_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
 IF EXISTS(SELECT 1 FROM buyer_hidden_orders WHERE order_id=p_order) THEN
  IF p_action='delete' THEN RETURN jsonb_build_object('outcome','deleted'); END IF;
  RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002';
 END IF;
 opts:=buyer_order_options(p_order);
 IF NOT coalesce((opts->>CASE p_action WHEN 'edit' THEN 'canEdit' WHEN 'cancel' THEN 'canCancel' ELSE 'canDelete' END)::boolean,false) THEN
  RAISE EXCEPTION 'Order is not editable or cancellable' USING ERRCODE='23514';
 END IF;
 IF p_action='edit' THEN
  IF EXISTS(SELECT 1 FROM cart_items WHERE buyer_id=p_actor) THEN RAISE EXCEPTION 'Empty cart required' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id WHERE g.order_id=p_order)>100 THEN RAISE EXCEPTION 'Cart limit' USING ERRCODE='23514'; END IF;
 END IF;
 -- Lock stock in global SKU order before cancellation of multiple seller groups.
 PERFORM 1 FROM product_skus k WHERE k.id IN (SELECT i.sku_id FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id WHERE g.order_id=p_order AND g.status='pending') ORDER BY k.id FOR UPDATE;
 FOR grp IN SELECT id FROM seller_orders WHERE order_id=p_order AND status='pending' ORDER BY id LOOP
  PERFORM cancel_seller_order(p_actor,grp.id,CASE p_action WHEN 'edit' THEN 'Buyer editing order via cart' WHEN 'delete' THEN 'Buyer removed order' ELSE 'Buyer cancelled order' END);
 END LOOP;
 IF p_action='edit' THEN
  INSERT INTO cart_items(buyer_id,sku_id,quantity)
  SELECT p_actor,i.sku_id,i.quantity FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id WHERE g.order_id=p_order;
  UPDATE carts SET updated_at=now() WHERE buyer_id=p_actor;
  RETURN jsonb_build_object('outcome','returned_to_cart');
 ELSIF p_action='delete' THEN
  INSERT INTO buyer_hidden_orders(order_id,buyer_id) VALUES(p_order,p_actor);
  RETURN jsonb_build_object('outcome','deleted');
 END IF;
 RETURN jsonb_build_object('outcome','cancelled');
END $$;
REVOKE ALL ON FUNCTION buyer_order_options(uuid),manage_buyer_order(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION manage_buyer_order(uuid,uuid,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(26,'Buyer order edit, cancel and logical removal');
COMMIT;
