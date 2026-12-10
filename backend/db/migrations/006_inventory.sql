-- V006: inventory and SKU management; existing stock_audit trigger remains authoritative.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=5) THEN RAISE EXCEPTION 'Migration 5 required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='marketplace_api' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Restricted API role required'; END IF;
END $$;
CREATE FUNCTION inventory_sku_json(k marketplace.product_skus) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace AS $$
 SELECT to_jsonb($1)||jsonb_build_object('price',($1).price::text,'sale_price',($1).sale_price::text);
$$;
CREATE FUNCTION inventory_read(p_actor uuid,p_product uuid,p_sku uuid,p_admin boolean,p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE sid uuid; result jsonb;
BEGIN
 IF p_admin IS TRUE THEN
  IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT marketplace.is_active_role(p_actor,'seller') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
  SELECT id INTO sid FROM marketplace.seller_profiles WHERE user_id=p_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM 1 FROM marketplace.products WHERE id=p_product AND (p_admin IS TRUE OR seller_id=sid);
 IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
 IF p_sku IS NULL THEN
  SELECT coalesce(jsonb_agg(marketplace.inventory_sku_json(k) ORDER BY k.created_at,k.id),'[]'::jsonb) INTO result FROM marketplace.product_skus k WHERE k.product_id=p_product;
 ELSE
  PERFORM 1 FROM marketplace.product_skus WHERE id=p_sku AND product_id=p_product;
  IF NOT FOUND THEN RAISE EXCEPTION 'SKU not found' USING ERRCODE='P0002'; END IF;
  IF p_limit IS NULL OR p_offset IS NULL OR p_limit NOT BETWEEN 1 AND 101 OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(h)||jsonb_build_object('id',h.id::text) ORDER BY h.occurred_at DESC,h.id DESC),'[]'::jsonb) INTO result FROM (SELECT id,sku_id,before_qty,after_qty,reason,occurred_at FROM marketplace.inventory_movements WHERE sku_id=p_sku ORDER BY occurred_at DESC,id DESC LIMIT p_limit OFFSET p_offset) h;
 END IF;
 RETURN result;
END $$;
CREATE FUNCTION manage_inventory(p_actor uuid,p_product uuid,p_sku uuid,p_action text,p_body jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE sid uuid; p marketplace.products%ROWTYPE; k marketplace.product_skus%ROWTYPE; old_stock integer; target integer; expected integer; note text;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('add','edit','stock') OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 sid:=marketplace.catalogue_seller(p_actor);
 SELECT * INTO p FROM marketplace.products WHERE id=p_product AND seller_id=sid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
 IF p.status='archived' THEN RAISE EXCEPTION 'Archived product' USING ERRCODE='23514'; END IF;
 IF p_action='add' THEN
  IF p_sku IS NOT NULL OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_body) AS x(key) WHERE key NOT IN ('skuCode','label','options','price','salePrice','stock')) THEN RAISE EXCEPTION 'Invalid SKU' USING ERRCODE='22023'; END IF;
  IF (SELECT count(*) FROM marketplace.product_skus WHERE product_id=p.id)>=50 THEN RAISE EXCEPTION 'SKU limit reached' USING ERRCODE='23514'; END IF;
  IF jsonb_typeof(p_body->'stock') IS DISTINCT FROM 'number' OR (p_body->>'stock') !~ '^(0|[1-9][0-9]*)$' OR (p_body->>'stock')::numeric NOT BETWEEN 0 AND 100000000 THEN RAISE EXCEPTION 'Invalid stock' USING ERRCODE='22023'; END IF;
  IF coalesce(length(btrim(p_body->>'skuCode')),0) NOT BETWEEN 1 AND 80 OR coalesce(length(btrim(p_body->>'label')),0) NOT BETWEEN 1 AND 100 OR jsonb_typeof(p_body->'options') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid SKU' USING ERRCODE='22023'; END IF;
  PERFORM set_config('marketplace.actor_id',p_actor::text,true); PERFORM set_config('marketplace.stock_reason','initial SKU stock',true);
  INSERT INTO marketplace.product_skus(product_id,sku_code,label,options,price,sale_price,stock) VALUES(p.id,p_body->>'skuCode',p_body->>'label',p_body->'options',(p_body->>'price')::numeric,(p_body->>'salePrice')::numeric,(p_body->>'stock')::integer) RETURNING * INTO k;
  PERFORM set_config('marketplace.actor_id','',true); PERFORM set_config('marketplace.stock_reason','',true);
 ELSE
  SELECT * INTO k FROM marketplace.product_skus WHERE id=p_sku AND product_id=p.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SKU not found' USING ERRCODE='P0002'; END IF;
  old_stock:=k.stock;
  IF p_action='stock' THEN
   IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_body) AS x(key) WHERE key NOT IN ('expectedStock','newStock','reason')) OR jsonb_typeof(p_body->'expectedStock') IS DISTINCT FROM 'number' OR jsonb_typeof(p_body->'newStock') IS DISTINCT FROM 'number' OR (p_body->>'expectedStock') !~ '^(0|[1-9][0-9]*)$' OR (p_body->>'newStock') !~ '^(0|[1-9][0-9]*)$' OR (p_body->>'expectedStock')::numeric NOT BETWEEN 0 AND 2147483647 OR (p_body->>'newStock')::numeric NOT BETWEEN 0 AND 100000000 THEN RAISE EXCEPTION 'Invalid stock adjustment' USING ERRCODE='22023'; END IF;
   expected:=(p_body->>'expectedStock')::integer; target:=(p_body->>'newStock')::integer; note:=btrim(p_body->>'reason');
   IF coalesce(length(note),0) NOT BETWEEN 1 AND 500 OR expected=target THEN RAISE EXCEPTION 'Reason and changed quantity required' USING ERRCODE='22023'; END IF;
   IF k.stock<>expected THEN RAISE EXCEPTION 'Stock changed; refresh before adjusting' USING ERRCODE='23514'; END IF;
   PERFORM set_config('marketplace.actor_id',p_actor::text,true); PERFORM set_config('marketplace.stock_reason',note,true);
   UPDATE marketplace.product_skus SET stock=target WHERE id=k.id RETURNING * INTO k;
   PERFORM set_config('marketplace.actor_id','',true); PERFORM set_config('marketplace.stock_reason','',true);
  ELSE
   IF p_body='{}'::jsonb OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_body) AS x(key) WHERE key NOT IN ('label','price','salePrice','active')) THEN RAISE EXCEPTION 'Invalid SKU edit' USING ERRCODE='22023'; END IF;
   IF p_body?'label' THEN k.label:=btrim(p_body->>'label'); END IF;
   IF p_body?'price' THEN k.price:=(p_body->>'price')::numeric; END IF;
   IF p_body?'salePrice' THEN k.sale_price:=(p_body->>'salePrice')::numeric; END IF;
   IF p_body?'active' THEN
    IF jsonb_typeof(p_body->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid active flag' USING ERRCODE='22023'; END IF;
    k.active:=(p_body->>'active')::boolean;
   END IF;
   IF coalesce(length(k.label),0) NOT BETWEEN 1 AND 100 OR k.price IS NULL OR k.price<=0 OR (k.sale_price IS NOT NULL AND k.sale_price>=k.price) THEN RAISE EXCEPTION 'Invalid SKU fields or price' USING ERRCODE='22023'; END IF;
   IF NOT k.active AND NOT EXISTS(SELECT 1 FROM marketplace.product_skus WHERE product_id=p.id AND id<>k.id AND active) THEN RAISE EXCEPTION 'At least one active SKU required; archive product instead' USING ERRCODE='23514'; END IF;
   UPDATE marketplace.product_skus SET label=k.label,price=k.price,sale_price=k.sale_price,active=k.active WHERE id=k.id RETURNING * INTO k;
  END IF;
 END IF;
 -- Material SKU edits require moderation; routine stock changes do not unpublish listings.
 IF p_action<>'stock' THEN
  UPDATE marketplace.products SET status='draft',reviewed_at=NULL,reviewed_by=NULL,moderation_note=NULL WHERE id=p.id;
 END IF;
 INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,'inventory_'||p_action,'sku',k.id::text,jsonb_build_object('product_id',p.id,'before_qty',old_stock,'after_qty',k.stock,'reason',note));
 RETURN marketplace.inventory_sku_json(k);
END $$;
REVOKE ALL ON FUNCTION inventory_sku_json(marketplace.product_skus),inventory_read(uuid,uuid,uuid,boolean,integer,integer),manage_inventory(uuid,uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_read(uuid,uuid,uuid,boolean,integer,integer),manage_inventory(uuid,uuid,uuid,text,jsonb) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(6,'SKU lifecycle, guarded stock adjustments and inventory history');
COMMIT;
