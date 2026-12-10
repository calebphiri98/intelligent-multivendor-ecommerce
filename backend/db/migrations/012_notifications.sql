BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=11) THEN RAISE EXCEPTION 'Migration 11 required'; END IF; END $$;
ALTER TABLE notifications ADD COLUMN entity_type text, ADD COLUMN entity_id uuid, ADD COLUMN payment_mode text CHECK(payment_mode IN ('test','live'));
CREATE INDEX notifications_owner_page_idx ON notifications(user_id,created_at DESC,id DESC);
-- Internal only. Recipients are derived from trusted rows, never client input.
CREATE FUNCTION notify_user(p_user uuid,p_kind text,p_title text,p_body text,p_entity text,p_id uuid,p_mode text) RETURNS void LANGUAGE sql SET search_path=pg_catalog,marketplace,pg_temp AS $$
 INSERT INTO notifications(user_id,kind,title,body,entity_type,entity_id,payment_mode)
 SELECT id,p_kind,p_title,p_body,p_entity,p_id,p_mode FROM users WHERE id=p_user AND status='active';
$$;
CREATE FUNCTION notify_admins(p_kind text,p_title text,p_body text,p_entity text,p_id uuid,p_mode text) RETURNS void LANGUAGE sql SET search_path=pg_catalog,marketplace,pg_temp AS $$
 INSERT INTO notifications(user_id,kind,title,body,entity_type,entity_id,payment_mode)
 SELECT u.id,p_kind,p_title,p_body,p_entity,p_id,p_mode FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role_code='admin' WHERE u.status='active';
$$;
CREATE FUNCTION notify_marketplace_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE recipient uuid; buyer uuid; mode text; payment_row payments%ROWTYPE; g record;
BEGIN
 IF TG_TABLE_NAME='payment_events' THEN
  IF NEW.event_type<>'paychangu_verified' THEN RETURN NEW; END IF;
  SELECT * INTO payment_row FROM payments WHERE id=NEW.payment_id AND method_code='paychangu' AND status='paid' AND provider_reference=NEW.event_key;
  IF NOT FOUND OR payment_row.provider_mode IS NULL THEN RETURN NEW; END IF;
  SELECT buyer_id INTO buyer FROM orders WHERE id=payment_row.order_id;
  PERFORM notify_user(buyer,'payment_confirmed','Payment confirmed','Your payment has been verified.','order',payment_row.order_id,payment_row.provider_mode);
  FOR g IN SELECT so.id,s.user_id FROM seller_orders so JOIN seller_profiles s ON s.id=so.seller_id WHERE so.order_id=payment_row.order_id AND so.status<>'cancelled' LOOP
   PERFORM notify_user(g.user_id,'paid_order','New paid order','A paid order is ready for your attention.','seller_order',g.id,payment_row.provider_mode);
  END LOOP;
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 END IF;
 IF TG_TABLE_NAME='seller_profiles' THEN
  IF NEW.status='pending' THEN
   PERFORM notify_admins('seller_application','Seller application','A seller application is ready for review.','seller',NEW.id,NULL);
  ELSE
   PERFORM notify_user(NEW.user_id,'seller_status','Seller status updated','Your seller application or business status is now '||NEW.status::text||'.','seller',NEW.id,NULL);
  END IF;
 ELSIF TG_TABLE_NAME='products' THEN
  IF NEW.status='pending' THEN
   PERFORM notify_admins('product_review','Product awaiting review','A product listing is ready for moderation.','product',NEW.id,NULL);
  ELSIF NEW.status IN ('published','rejected') THEN
   SELECT user_id INTO recipient FROM seller_profiles WHERE id=NEW.seller_id;
   PERFORM notify_user(recipient,'product_status','Product status updated','Your product is now '||NEW.status::text||'.','product',NEW.id,NULL);
  END IF;
 ELSIF TG_TABLE_NAME='seller_orders' THEN
  -- Orders without a bound payment mode cannot safely be exposed across modes.
  SELECT provider_mode INTO mode FROM payments WHERE order_id=NEW.order_id AND method_code='paychangu' AND status='paid' AND fulfilment_paid(NEW.order_id,provider_mode);
  IF mode IS NULL THEN RETURN NEW; END IF;
  SELECT buyer_id INTO buyer FROM orders WHERE id=NEW.order_id;
  PERFORM notify_user(buyer,'order_status','Order status updated','Your seller order is now '||NEW.status::text||'.','seller_order',NEW.id,mode);
  IF NEW.status='delivered' THEN
   SELECT user_id INTO recipient FROM seller_profiles WHERE id=NEW.seller_id;
   PERFORM notify_user(recipient,'order_delivered','Order delivered','Receipt of a seller order has been confirmed.','seller_order',NEW.id,mode);
  END IF;
 ELSIF TG_TABLE_NAME='product_reviews' THEN
  SELECT o.buyer_id,p.provider_mode INTO buyer,mode FROM order_items i JOIN seller_orders so ON so.id=i.seller_order_id JOIN orders o ON o.id=so.order_id JOIN payments p ON p.order_id=o.id AND p.status='paid' AND p.method_code='paychangu' WHERE i.id=NEW.order_item_id AND fulfilment_paid(o.id,p.provider_mode);
  IF mode IS NULL THEN RETURN NEW; END IF;
  IF NEW.status='pending' THEN
   PERFORM notify_admins('review_pending','Review awaiting moderation','A verified purchase review is ready for moderation.','review',NEW.id,mode);
  ELSE
   PERFORM notify_user(buyer,'review_status','Review status updated','Your product review is now '||NEW.status||'.','review',NEW.id,mode);
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notify_seller_status AFTER INSERT OR UPDATE OF status ON seller_profiles FOR EACH ROW EXECUTE FUNCTION notify_marketplace_change();
CREATE TRIGGER notify_product_status AFTER INSERT OR UPDATE OF status ON products FOR EACH ROW EXECUTE FUNCTION notify_marketplace_change();
CREATE TRIGGER notify_paid_order AFTER INSERT ON payment_events FOR EACH ROW EXECUTE FUNCTION notify_marketplace_change();
CREATE TRIGGER notify_fulfilment_status AFTER UPDATE OF status ON seller_orders FOR EACH ROW EXECUTE FUNCTION notify_marketplace_change();
CREATE TRIGGER notify_review_status AFTER INSERT OR UPDATE OF status ON product_reviews FOR EACH ROW EXECUTE FUNCTION notify_marketplace_change();
CREATE FUNCTION notification_access(p_actor uuid,p_mode text) RETURNS void LANGUAGE plpgsql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('test','live') THEN RAISE EXCEPTION 'Invalid mode' USING ERRCODE='22023'; END IF;
 IF NOT (is_active_role(p_actor,'buyer') OR is_active_role(p_actor,'seller') OR is_active_role(p_actor,'admin')) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION notification_read(p_actor uuid,p_mode text,p_unread boolean,p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE items jsonb; unread bigint;
BEGIN
 PERFORM notification_access(p_actor,p_mode);
 IF p_unread IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 51 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
 SELECT count(*) INTO unread FROM notifications WHERE user_id=p_actor AND (payment_mode IS NULL OR payment_mode=p_mode) AND read_at IS NULL;
 SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC,n.id DESC),'[]'::jsonb) INTO items FROM (SELECT id,kind,title,body,entity_type,entity_id,read_at,created_at FROM notifications WHERE user_id=p_actor AND (payment_mode IS NULL OR payment_mode=p_mode) AND (NOT p_unread OR read_at IS NULL) ORDER BY created_at DESC,id DESC LIMIT p_limit OFFSET p_offset) n;
 RETURN jsonb_build_object('items',items,'unreadCount',unread);
END $$;
CREATE FUNCTION notification_mark_read(p_actor uuid,p_mode text,p_id uuid,p_all boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE changed bigint; seen timestamptz;
BEGIN
 PERFORM notification_access(p_actor,p_mode);
 IF p_all IS NULL OR (p_all AND p_id IS NOT NULL) OR (NOT p_all AND p_id IS NULL) THEN RAISE EXCEPTION 'Invalid selection' USING ERRCODE='22023'; END IF;
 IF p_all THEN
  UPDATE notifications SET read_at=now() WHERE user_id=p_actor AND (payment_mode IS NULL OR payment_mode=p_mode) AND read_at IS NULL;
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN jsonb_build_object('updated',changed);
 END IF;
 SELECT read_at INTO seen FROM notifications WHERE id=p_id AND user_id=p_actor AND (payment_mode IS NULL OR payment_mode=p_mode) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Notification not found' USING ERRCODE='P0002'; END IF;
 IF seen IS NULL THEN UPDATE notifications SET read_at=now() WHERE id=p_id RETURNING read_at INTO seen; END IF;
 RETURN jsonb_build_object('id',p_id,'read_at',seen);
END $$;
REVOKE ALL ON FUNCTION notify_user(uuid,text,text,text,text,uuid,text),notify_admins(text,text,text,text,uuid,text),notify_marketplace_change(),notification_access(uuid,text),notification_read(uuid,text,boolean,integer,integer),notification_mark_read(uuid,text,uuid,boolean) FROM PUBLIC,marketplace_api;
REVOKE ALL ON TABLE notifications FROM marketplace_api;
GRANT EXECUTE ON FUNCTION notification_read(uuid,text,boolean,integer,integer),notification_mark_read(uuid,text,uuid,boolean) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(12,'Transactional marketplace notifications and recipient-scoped inbox');
COMMIT;
