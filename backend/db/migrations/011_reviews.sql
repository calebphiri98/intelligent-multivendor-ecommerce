BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=10) THEN RAISE EXCEPTION 'Migration 10 required'; END IF; END $$;
-- Existing uniqueness is per purchased order item, including repeat purchases.
CREATE INDEX product_reviews_status_created_idx ON product_reviews(status,created_at DESC,id);
CREATE FUNCTION review_json(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT jsonb_build_object('id',r.id,'order_item_id',r.order_item_id,'product_id',i.product_id,'product_name',i.product_name,'rating',r.rating,'body',r.body,'status',r.status,'created_at',r.created_at,'updated_at',r.updated_at) FROM product_reviews r JOIN order_items i ON i.id=r.order_item_id WHERE r.id=p_id;
$$;
CREATE FUNCTION review_read(p_actor uuid,p_role text,p_mode text,p_product uuid,p_status text,p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb; total bigint; average numeric;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('test','live') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 51 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 OR (p_status IS NOT NULL AND p_status NOT IN ('pending','published','hidden')) THEN RAISE EXCEPTION 'Invalid review query' USING ERRCODE='22023'; END IF;
 IF p_role='public' THEN
  IF p_product IS NULL OR NOT EXISTS(SELECT 1 FROM public_catalogue_products WHERE id=p_product) THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
  SELECT count(*),round(avg(r.rating),2) INTO total,average FROM product_reviews r JOIN order_items i ON i.id=r.order_item_id JOIN seller_orders g ON g.id=i.seller_order_id WHERE i.product_id=p_product AND r.status='published' AND g.status='delivered' AND fulfilment_paid(g.order_id,p_mode);
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]'::jsonb) INTO result FROM (SELECT r.id,r.rating,r.body,r.created_at,r.updated_at,true AS verified_purchase FROM product_reviews r JOIN order_items i ON i.id=r.order_item_id JOIN seller_orders g ON g.id=i.seller_order_id WHERE i.product_id=p_product AND r.status='published' AND g.status='delivered' AND fulfilment_paid(g.order_id,p_mode) ORDER BY r.created_at DESC,r.id LIMIT p_limit OFFSET p_offset) x;
  RETURN jsonb_build_object('items',result,'reviewCount',total,'averageRating',average);
 END IF;
 IF p_role IS NULL OR p_role NOT IN ('buyer','admin') OR NOT is_active_role(p_actor,p_role) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_role='buyer' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.placed_at DESC,x.order_item_id),'[]'::jsonb) INTO result FROM (SELECT i.id AS order_item_id,i.product_id,i.product_name,o.placed_at,review_json(r.id) AS review FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id JOIN orders o ON o.id=g.order_id LEFT JOIN product_reviews r ON r.order_item_id=i.id WHERE o.buyer_id=p_actor AND g.status='delivered' AND fulfilment_paid(o.id,p_mode) ORDER BY o.placed_at DESC,i.id LIMIT p_limit OFFSET p_offset) x;
 ELSE
  SELECT coalesce(jsonb_agg(x.review ORDER BY x.created_at DESC,x.id),'[]'::jsonb) INTO result FROM (SELECT r.id,r.created_at,review_json(r.id) AS review FROM product_reviews r JOIN order_items i ON i.id=r.order_item_id JOIN seller_orders g ON g.id=i.seller_order_id WHERE (p_status IS NULL OR r.status=p_status) AND g.status='delivered' AND fulfilment_paid(g.order_id,p_mode) ORDER BY r.created_at DESC,r.id LIMIT p_limit OFFSET p_offset) x;
 END IF;
 RETURN jsonb_build_object('items',result);
END $$;
CREATE FUNCTION review_write(p_actor uuid,p_mode text,p_item uuid,p_rating integer,p_body text,p_edit boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE rid uuid; oid uuid; gid uuid; old_status text;
BEGIN
 IF NOT is_active_role(p_actor,'buyer') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('test','live') OR p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 OR length(p_body)>4000 OR p_edit IS NULL THEN RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023'; END IF;
 SELECT o.id,g.id INTO oid,gid FROM order_items i JOIN seller_orders g ON g.id=i.seller_order_id JOIN orders o ON o.id=g.order_id WHERE i.id=p_item AND o.buyer_id=p_actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order item not found' USING ERRCODE='P0002'; END IF;
 PERFORM 1 FROM orders WHERE id=oid FOR UPDATE;
 PERFORM 1 FROM seller_orders WHERE id=gid AND status='delivered' FOR UPDATE;
 IF NOT FOUND OR NOT fulfilment_paid(oid,p_mode) THEN RAISE EXCEPTION 'Delivered verified purchase required' USING ERRCODE='23514'; END IF;
 SELECT id,status INTO rid,old_status FROM product_reviews WHERE order_item_id=p_item FOR UPDATE;
 IF p_edit THEN
  IF rid IS NULL THEN RAISE EXCEPTION 'Review not found' USING ERRCODE='P0002'; END IF;
  UPDATE product_reviews SET rating=p_rating,body=nullif(btrim(p_body),''),status='pending' WHERE id=rid;
 ELSE
  IF rid IS NOT NULL THEN RAISE EXCEPTION 'Review already exists' USING ERRCODE='23505'; END IF;
  INSERT INTO product_reviews(order_item_id,rating,body) VALUES(p_item,p_rating,nullif(btrim(p_body),'')) RETURNING id INTO rid;
 END IF;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,CASE WHEN p_edit THEN 'review_edited' ELSE 'review_created' END,'review',rid::text,jsonb_build_object('previous_status',old_status,'status','pending'));
 RETURN review_json(rid);
END $$;
CREATE FUNCTION review_moderate(p_actor uuid,p_mode text,p_id uuid,p_expected text,p_next text,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE r product_reviews%ROWTYPE; oid uuid; gid uuid;
BEGIN
 IF NOT is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('test','live') OR p_expected IS NULL OR p_expected NOT IN ('pending','published','hidden') OR p_next IS NULL OR p_next NOT IN ('published','hidden') OR p_next=p_expected OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid moderation' USING ERRCODE='22023'; END IF;
 SELECT g.order_id,g.id INTO oid,gid FROM product_reviews r0 JOIN order_items i ON i.id=r0.order_item_id JOIN seller_orders g ON g.id=i.seller_order_id WHERE r0.id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review not found' USING ERRCODE='P0002'; END IF;
 PERFORM 1 FROM orders WHERE id=oid FOR UPDATE;
 PERFORM 1 FROM seller_orders WHERE id=gid AND status='delivered' FOR UPDATE;
 IF NOT FOUND OR NOT fulfilment_paid(oid,p_mode) THEN RAISE EXCEPTION 'Review not eligible' USING ERRCODE='23514'; END IF;
 SELECT * INTO r FROM product_reviews WHERE id=p_id FOR UPDATE;
 IF r.status IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Review status changed' USING ERRCODE='23514'; END IF;
 UPDATE product_reviews SET status=p_next WHERE id=p_id;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,'review_moderated','review',p_id::text,jsonb_build_object('from',p_expected,'to',p_next,'reason',btrim(p_reason)));
 RETURN review_json(p_id);
END $$;
REVOKE ALL ON FUNCTION review_json(uuid),review_read(uuid,text,text,uuid,text,integer,integer),review_write(uuid,text,uuid,integer,text,boolean),review_moderate(uuid,text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION review_read(uuid,text,text,uuid,text,integer,integer),review_write(uuid,text,uuid,integer,text,boolean),review_moderate(uuid,text,uuid,text,text,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(11,'Verified purchase reviews and moderated mode-scoped ratings');
COMMIT;
