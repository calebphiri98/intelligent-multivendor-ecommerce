BEGIN;
SET LOCAL search_path=pg_catalog,marketplace,pg_temp;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=24) THEN RAISE EXCEPTION 'Migration 24 required'; END IF; END $$;

-- Account versions must change even for multiple decisions within one transaction.
CREATE FUNCTION marketplace.touch_account_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN NEW.updated_at:=greatest(clock_timestamp(),OLD.updated_at+interval '1 microsecond'); RETURN NEW; END $$;
DROP TRIGGER touch_updated_at ON users;
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_account_version();
REVOKE ALL ON FUNCTION marketplace.touch_account_version() FROM PUBLIC;

CREATE FUNCTION marketplace.admin_user_directory(actor uuid, role_filter text, state_filter text, search_text text, page_limit integer, page_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF NOT is_active_role(actor,'admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF role_filter NOT IN ('','buyer','seller','admin') OR state_filter NOT IN ('','active','suspended','deactivated') OR length(search_text)>254 OR page_limit NOT BETWEEN 1 AND 100 OR page_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid filters' USING ERRCODE='22023'; END IF;
 RETURN (SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(x)-'rn' ORDER BY x.created_at DESC,x.id) FILTER(WHERE x.rn<=page_limit),'[]'::jsonb),'hasMore',count(*)>page_limit)
 FROM (SELECT u.id,u.full_name AS name,u.email,u.status,to_jsonb(u.updated_at) AS version,u.created_at,
 ARRAY(SELECT role_code FROM user_roles WHERE user_id=u.id ORDER BY role_code) AS roles,s.id AS seller_id,s.status AS seller_status,s.business_name,
 row_number() OVER(ORDER BY u.created_at DESC,u.id) - page_offset AS rn
 FROM users u LEFT JOIN seller_profiles s ON s.user_id=u.id
 WHERE (role_filter='' OR EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND role_code=role_filter))
 AND (state_filter='' OR u.status::text=state_filter)
 AND strpos(lower(u.full_name||' '||u.email||' '||coalesce(s.business_name,'')),lower(search_text))>0
 ORDER BY u.created_at DESC,u.id LIMIT page_limit+1 OFFSET page_offset) x);
END $$;

-- Only deactivated, consent-disabled buyers with no orders can lose their privacy row.
-- Runtime has no direct delete grant. Audit and financial history remain immutable.
CREATE FUNCTION marketplace.guard_privacy_removal() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF OLD.personalization_enabled OR NOT EXISTS(SELECT 1 FROM users WHERE id=OLD.buyer_id AND status='deactivated') OR EXISTS(SELECT 1 FROM orders WHERE buyer_id=OLD.buyer_id) THEN
 RAISE EXCEPTION 'Privacy history requires retention' USING ERRCODE='23514'; END IF;
 RETURN OLD;
END $$;
DROP TRIGGER privacy_no_delete ON privacy_preferences;
CREATE TRIGGER privacy_no_delete BEFORE DELETE ON privacy_preferences FOR EACH ROW EXECUTE FUNCTION guard_privacy_removal();

CREATE FUNCTION marketplace.admin_account_decision(actor uuid,target uuid,decision text,explanation text,expected_version timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE u users%ROWTYPE; sid uuid; role_name text; retained boolean:=false; state account_state; outcome text;
BEGIN
 IF actor=target OR NOT is_active_role(actor,'admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF decision NOT IN ('suspend','reactivate','delete') OR length(btrim(explanation)) NOT BETWEEN 5 AND 500 OR expected_version IS NULL THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 SELECT * INTO u FROM users WHERE id=target FOR UPDATE;
 IF NOT FOUND OR (SELECT count(*) FROM user_roles WHERE user_id=target)<>1 OR EXISTS(SELECT 1 FROM user_roles WHERE user_id=target AND role_code='admin') THEN RAISE EXCEPTION 'Protected account' USING ERRCODE='42501'; END IF;
 SELECT role_code INTO role_name FROM user_roles WHERE user_id=target;
 SELECT id INTO sid FROM seller_profiles WHERE user_id=target FOR UPDATE;
 IF u.updated_at IS DISTINCT FROM expected_version OR u.status='deactivated' THEN RAISE EXCEPTION 'Account changed' USING ERRCODE='23514'; END IF;
 IF decision='suspend' OR decision='reactivate' THEN
  IF decision='suspend' AND u.status='active' THEN state:='suspended';
  ELSIF decision='reactivate' AND u.status='suspended' THEN state:='active';
  ELSE RAISE EXCEPTION 'Invalid transition' USING ERRCODE='23514'; END IF;
  UPDATE users SET status=state,updated_at=clock_timestamp() WHERE id=target;
  UPDATE auth_tokens SET revoked_at=clock_timestamp() WHERE user_id=target AND revoked_at IS NULL;
  outcome:=state::text;
 ELSE
  -- Lock relevant commerce rows. A checkout also locks user/seller rows before committing.
  PERFORM 1 FROM orders o WHERE o.buyer_id=target OR EXISTS(SELECT 1 FROM seller_orders g WHERE g.order_id=o.id AND g.seller_id=sid) ORDER BY o.id FOR UPDATE;
  PERFORM 1 FROM seller_orders g WHERE g.seller_id=sid OR EXISTS(SELECT 1 FROM orders o WHERE o.id=g.order_id AND o.buyer_id=target) ORDER BY g.id FOR UPDATE;
  PERFORM 1 FROM payments p WHERE EXISTS(SELECT 1 FROM orders o WHERE o.id=p.order_id AND (o.buyer_id=target OR EXISTS(SELECT 1 FROM seller_orders g WHERE g.order_id=o.id AND g.seller_id=sid))) ORDER BY p.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM orders o JOIN seller_orders g ON g.order_id=o.id WHERE (o.buyer_id=target OR g.seller_id=sid) AND (
    g.status NOT IN ('delivered','cancelled') OR
    EXISTS(SELECT 1 FROM payments p WHERE p.order_id=o.id AND (p.status='pending' OR (g.status='cancelled' AND p.status IN ('paid','partially_refunded')) OR EXISTS(SELECT 1 FROM refunds f WHERE f.payment_id=p.id AND f.status IN ('requested','approved','failed'))))
  )) OR EXISTS(SELECT 1 FROM support_cases c WHERE c.status IN ('open','reviewing') AND (c.opened_by=target OR c.seller_id=sid OR EXISTS(SELECT 1 FROM seller_orders g JOIN orders o ON o.id=g.order_id WHERE g.id=c.seller_order_id AND (o.buyer_id=target OR g.seller_id=sid)))) THEN
   RAISE EXCEPTION 'Unresolved commerce or support records' USING ERRCODE='P2501';
  END IF;
  UPDATE users SET status='deactivated',email='removed-'||target::text||'@example.invalid',full_name='Removed account',phone=NULL,email_verified_at=NULL,password_hash=repeat('!',64),updated_at=clock_timestamp() WHERE id=target;
  DELETE FROM auth_tokens WHERE user_id=target;
  DELETE FROM notifications WHERE user_id=target;
  IF role_name='buyer' THEN
   UPDATE privacy_preferences SET personalization_enabled=false WHERE buyer_id=target;
   DELETE FROM cart_items WHERE buyer_id=target;
   DELETE FROM carts WHERE buyer_id=target;
   DELETE FROM wishlist_items WHERE buyer_id=target;
   DELETE FROM addresses WHERE buyer_id=target;
  ELSE
   UPDATE seller_profiles SET status='suspended',business_name='Removed seller',slug='removed-'||target::text,description='',contact_phone=NULL,contact_email=NULL,district='Removed',location_details=NULL,logo_object_key=NULL,banner_object_key=NULL,review_note=NULL WHERE id=sid;
   UPDATE products SET status='archived' WHERE seller_id=sid;
  END IF;
  -- Attempt physical removal only when all durable foreign keys permit it.
  -- A failed attempt rolls back just this block; anonymization above remains.
  BEGIN
   IF role_name='buyer' THEN
    DELETE FROM privacy_preferences WHERE buyer_id=target;
    DELETE FROM buyer_profiles WHERE user_id=target;
   ELSE
    DELETE FROM seller_profiles WHERE id=sid;
   END IF;
   DELETE FROM user_roles WHERE user_id=target;
   DELETE FROM users WHERE id=target;
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN retained:=true;
  END;
  outcome:=CASE WHEN retained THEN 'anonymized' ELSE 'deleted' END;
 END IF;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(actor,'account_'||decision,'user',target::text,jsonb_build_object('reason',btrim(explanation),'from',u.status,'outcome',outcome));
 RETURN jsonb_build_object('outcome',outcome);
END $$;

CREATE FUNCTION marketplace.admin_delete_category(actor uuid,target uuid,expected_slug text,explanation text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE c categories%ROWTYPE;
BEGIN
 IF NOT is_active_role(actor,'admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF length(btrim(explanation)) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'Invalid reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM categories WHERE id=target FOR UPDATE;
 IF NOT FOUND OR c.slug IS DISTINCT FROM expected_slug THEN RAISE EXCEPTION 'Category changed' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM products WHERE category_id=target) OR EXISTS(SELECT 1 FROM categories WHERE parent_id=target) THEN RAISE EXCEPTION 'Category is in use' USING ERRCODE='P2502'; END IF;
 DELETE FROM categories WHERE id=target;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(actor,'category_delete','category',target::text,jsonb_build_object('reason',btrim(explanation),'slug',c.slug));
 RETURN jsonb_build_object('deleted',true);
END $$;
REVOKE ALL ON FUNCTION marketplace.admin_user_directory(uuid,text,text,text,integer,integer),marketplace.admin_account_decision(uuid,uuid,text,text,timestamptz),marketplace.admin_delete_category(uuid,uuid,text,text),marketplace.guard_privacy_removal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.admin_user_directory(uuid,text,text,text,integer,integer),marketplace.admin_account_decision(uuid,uuid,text,text,timestamptz),marketplace.admin_delete_category(uuid,uuid,text,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(25,'Administrator directory and guarded account/category removal');
COMMIT;
