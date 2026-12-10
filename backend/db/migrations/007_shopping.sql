-- V007: buyer carts, wishlists and consent-aware shopping events.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=6) THEN RAISE EXCEPTION 'Migration 6 required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='marketplace_api' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Restricted API role required'; END IF;
END $$;
CREATE FUNCTION shopping_event(p_buyer uuid,p_product uuid,p_event marketplace.interaction_kind) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,marketplace AS $$
BEGIN
 -- Serialize optional event insertion with consent withdrawal; original trigger also checks consent.
 PERFORM 1 FROM marketplace.privacy_preferences WHERE buyer_id=p_buyer AND personalization_enabled FOR SHARE;
 IF FOUND THEN
  INSERT INTO marketplace.user_interactions(buyer_id,event_type,product_id,category_id)
  SELECT p_buyer,p_event,id,category_id FROM marketplace.products WHERE id=p_product;
 END IF;
END $$;
CREATE FUNCTION shopping_read(p_actor uuid,p_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE result jsonb;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_kind='cart' THEN
  WITH lines AS (
   SELECT ci.sku_id,ci.quantity,ci.added_at,p.id AS product_id,p.name,p.seller_id,p.business_name,k.label,k.options,k.stock,
    coalesce(k.sale_price,k.price) AS unit_price,
    CASE WHEN k.id IS NULL THEN 'unavailable' WHEN k.stock<ci.quantity THEN 'insufficient_stock' ELSE 'available' END AS state,
    (SELECT i.id FROM marketplace.public_catalogue_images i WHERE i.product_id=p.id ORDER BY i.position LIMIT 1) AS image_id
   FROM marketplace.cart_items ci
   LEFT JOIN marketplace.public_catalogue_skus k ON k.id=ci.sku_id
   LEFT JOIN marketplace.public_catalogue_products p ON p.id=k.product_id
   WHERE ci.buyer_id=p_actor
  )
  SELECT jsonb_build_object('currency','MWK','items',coalesce(jsonb_agg(to_jsonb(lines)||jsonb_build_object('unit_price',unit_price::text,'line_total',(unit_price*quantity)::text) ORDER BY added_at,sku_id),'[]'::jsonb),
   'itemCount',count(*),'totalQuantity',coalesce(sum(quantity),0),'availableSubtotal',coalesce(sum(unit_price*quantity) FILTER(WHERE state='available'),0.00)::text,
   'checkoutReady',count(*)>0 AND coalesce(bool_and(state='available'),false)) INTO result FROM lines;
 ELSIF p_kind='wishlist' THEN
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('product_id',w.product_id,'created_at',w.created_at,'name',p.name,'seller_id',p.seller_id,'business_name',p.business_name,'min_price',p.min_price::text,'available_stock',p.available_stock,'available',p.id IS NOT NULL,'image_id',(SELECT i.id FROM marketplace.public_catalogue_images i WHERE i.product_id=p.id ORDER BY i.position LIMIT 1)) ORDER BY w.created_at DESC,w.product_id),'[]'::jsonb),'currency','MWK') INTO result
  FROM marketplace.wishlist_items w LEFT JOIN marketplace.public_catalogue_products p ON p.id=w.product_id WHERE w.buyer_id=p_actor;
 ELSIF p_kind='privacy' THEN
  SELECT jsonb_build_object('personalizationEnabled',p.personalization_enabled,'updatedAt',p.updated_at,'interactionCount',(SELECT count(*) FROM marketplace.user_interactions WHERE buyer_id=p_actor)) INTO result FROM marketplace.privacy_preferences p WHERE p.buyer_id=p_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'Privacy record missing' USING ERRCODE='P0002'; END IF;
 ELSE RAISE EXCEPTION 'Invalid read operation' USING ERRCODE='22023'; END IF;
 RETURN result;
END $$;
CREATE FUNCTION shopping_write(p_actor uuid,p_action text,p_id uuid,p_quantity integer,p_consent boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE old_qty integer; stock_qty integer; product uuid; changed integer;
BEGIN
 -- Same lock order as checkout: buyer user, then cart. Serializes cart and wishlist changes.
 PERFORM 1 FROM marketplace.users WHERE id=p_actor AND status='active' FOR UPDATE;
 IF NOT FOUND OR NOT marketplace.is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501'; END IF;
 IF p_action='privacy' THEN
  IF p_consent IS NULL OR p_id IS NOT NULL OR p_quantity IS NOT NULL THEN RAISE EXCEPTION 'Invalid consent' USING ERRCODE='22023'; END IF;
  UPDATE marketplace.privacy_preferences SET personalization_enabled=p_consent WHERE buyer_id=p_actor AND personalization_enabled IS DISTINCT FROM p_consent;
  RETURN marketplace.shopping_read(p_actor,'privacy');
 END IF;
 IF p_id IS NULL OR p_consent IS NOT NULL OR p_action IS NULL OR p_action NOT IN ('cart_set','cart_remove','wishlist_add','wishlist_remove') THEN RAISE EXCEPTION 'Invalid shopping operation' USING ERRCODE='22023'; END IF;
 IF p_action<>'cart_set' AND p_quantity IS NOT NULL THEN RAISE EXCEPTION 'Unexpected quantity' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM marketplace.carts WHERE buyer_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cart missing' USING ERRCODE='P0002'; END IF;
 IF p_action='cart_set' THEN
  IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10000 THEN RAISE EXCEPTION 'Invalid quantity' USING ERRCODE='22023'; END IF;
  SELECT k.product_id,k.stock INTO product,stock_qty FROM marketplace.public_catalogue_skus k WHERE k.id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SKU unavailable' USING ERRCODE='P0002'; END IF;
  IF stock_qty<p_quantity THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='23514'; END IF;
  SELECT quantity INTO old_qty FROM marketplace.cart_items WHERE buyer_id=p_actor AND sku_id=p_id;
  IF old_qty IS NULL AND (SELECT count(*) FROM marketplace.cart_items WHERE buyer_id=p_actor)>=100 THEN RAISE EXCEPTION 'Cart limit reached' USING ERRCODE='23514'; END IF;
  IF old_qty IS DISTINCT FROM p_quantity THEN
   INSERT INTO marketplace.cart_items(buyer_id,sku_id,quantity) VALUES(p_actor,p_id,p_quantity) ON CONFLICT(buyer_id,sku_id) DO UPDATE SET quantity=excluded.quantity;
   UPDATE marketplace.carts SET updated_at=now() WHERE buyer_id=p_actor;
   PERFORM marketplace.shopping_event(p_actor,product,CASE WHEN p_quantity>coalesce(old_qty,0) THEN 'cart_add'::marketplace.interaction_kind ELSE 'cart_remove'::marketplace.interaction_kind END);
  END IF;
  RETURN marketplace.shopping_read(p_actor,'cart');
 ELSIF p_action='cart_remove' THEN
  DELETE FROM marketplace.cart_items WHERE buyer_id=p_actor AND sku_id=p_id;
  IF FOUND THEN
   SELECT product_id INTO product FROM marketplace.product_skus WHERE id=p_id;
   UPDATE marketplace.carts SET updated_at=now() WHERE buyer_id=p_actor;
   PERFORM marketplace.shopping_event(p_actor,product,'cart_remove');
  END IF;
  RETURN marketplace.shopping_read(p_actor,'cart');
 ELSIF p_action='wishlist_add' THEN
  IF NOT EXISTS(SELECT 1 FROM marketplace.public_catalogue_products WHERE id=p_id) THEN RAISE EXCEPTION 'Product unavailable' USING ERRCODE='P0002'; END IF;
  IF NOT EXISTS(SELECT 1 FROM marketplace.wishlist_items WHERE buyer_id=p_actor AND product_id=p_id) THEN
   IF (SELECT count(*) FROM marketplace.wishlist_items WHERE buyer_id=p_actor)>=100 THEN RAISE EXCEPTION 'Wishlist limit reached' USING ERRCODE='23514'; END IF;
   INSERT INTO marketplace.wishlist_items(buyer_id,product_id) VALUES(p_actor,p_id);
   PERFORM marketplace.shopping_event(p_actor,p_id,'wishlist_add');
  END IF;
 ELSE
  DELETE FROM marketplace.wishlist_items WHERE buyer_id=p_actor AND product_id=p_id;
  IF FOUND THEN PERFORM marketplace.shopping_event(p_actor,p_id,'wishlist_remove'); END IF;
 END IF;
 RETURN marketplace.shopping_read(p_actor,'wishlist');
END $$;
REVOKE ALL ON FUNCTION shopping_event(uuid,uuid,marketplace.interaction_kind),shopping_read(uuid,text),shopping_write(uuid,text,uuid,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shopping_read(uuid,text),shopping_write(uuid,text,uuid,integer,boolean) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(7,'Buyer carts, wishlists and consent-aware shopping interactions');
COMMIT;
