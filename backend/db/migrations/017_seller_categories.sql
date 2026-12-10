-- Seller-managed shared categories. Preserve existing migration 016 and request history.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=16) THEN RAISE EXCEPTION 'Migration 16 required'; END IF;
END $$;
ALTER TABLE categories ADD COLUMN created_by_seller_id uuid REFERENCES seller_profiles(id), ADD COLUMN seller_created_at timestamptz;
ALTER TABLE categories ADD CONSTRAINT seller_category_provenance CHECK ((created_by_seller_id IS NULL)=(seller_created_at IS NULL));
CREATE INDEX seller_category_creation_idx ON categories(created_by_seller_id,seller_created_at);
ALTER TABLE category_requests ADD COLUMN retired_at timestamptz;
UPDATE category_requests SET retired_at=now() WHERE status='pending';
-- Historical status is preserved, but no pending request can be acted on by the runtime role.
REVOKE ALL ON FUNCTION category_request_open(uuid,text,uuid,text),category_request_list(uuid,boolean,text,integer,integer),category_request_decide(uuid,uuid,text,text,text) FROM PUBLIC,marketplace_api;
CREATE OR REPLACE FUNCTION manage_category(p_actor uuid,p_id uuid,p_body jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE c marketplace.categories%ROWTYPE;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 LOCK TABLE marketplace.categories IN SHARE ROW EXCLUSIVE MODE;
 IF p_id IS NULL THEN RAISE EXCEPTION 'Only sellers may create categories' USING ERRCODE='42501';
 ELSE
  SELECT * INTO c FROM marketplace.categories WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Category not found' USING ERRCODE='P0002'; END IF;
  IF p_body?'name' THEN c.name:=btrim(p_body->>'name'); END IF;
  IF p_body?'active' THEN c.active:=(p_body->>'active')::boolean; END IF;
  IF c.name IS NULL OR length(c.name) NOT BETWEEN 1 AND 100 OR c.active IS NULL THEN RAISE EXCEPTION 'Invalid category' USING ERRCODE='22023'; END IF;
  IF NOT c.active AND EXISTS(SELECT 1 FROM marketplace.categories WHERE parent_id=c.id AND active) THEN RAISE EXCEPTION 'Deactivate child categories first' USING ERRCODE='23514'; END IF;
  IF c.active AND c.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM marketplace.categories WHERE id=c.parent_id AND active) THEN RAISE EXCEPTION 'Parent inactive' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM marketplace.categories x WHERE x.id<>c.id AND x.parent_id IS NOT DISTINCT FROM c.parent_id AND marketplace.category_name_key(x.name)=marketplace.category_name_key(c.name)) THEN RAISE EXCEPTION 'Category already exists' USING ERRCODE='23505'; END IF;
  UPDATE marketplace.categories SET name=c.name,active=c.active WHERE id=p_id RETURNING * INTO c;
 END IF;
 INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,'category_updated','category',c.id::text,jsonb_build_object('active',c.active));
 RETURN to_jsonb(c);
END $$;
CREATE FUNCTION seller_create_category(a uuid,n text,parent uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE sid uuid; proposed text; c categories%ROWTYPE;
BEGIN
 sid:=catalogue_seller(a);
 IF n IS NULL OR length(btrim(n)) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid category name' USING ERRCODE='22023'; END IF;
 proposed:=category_slug(n);
 IF proposed IS NULL OR proposed='' OR length(proposed)>100 THEN RAISE EXCEPTION 'Invalid category slug' USING ERRCODE='22023'; END IF;
 LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE;
 IF parent IS NOT NULL AND NOT EXISTS(SELECT 1 FROM categories WHERE id=parent AND active) THEN RAISE EXCEPTION 'Parent unavailable' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM categories x WHERE x.slug=proposed OR (x.parent_id IS NOT DISTINCT FROM parent AND category_name_key(x.name)=category_name_key(n))) THEN RAISE EXCEPTION 'Category already exists' USING ERRCODE='23505'; END IF;
 IF (SELECT count(*) FROM categories WHERE created_by_seller_id=sid AND seller_created_at>=now()-interval '24 hours')>=10 THEN RAISE EXCEPTION 'Category creation limit reached' USING ERRCODE='54000'; END IF;
 INSERT INTO categories(name,slug,parent_id,created_by_seller_id,seller_created_at) VALUES(btrim(n),proposed,parent,sid,now()) RETURNING * INTO c;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(a,'category_created','category',c.id::text,jsonb_build_object('sellerId',sid,'slug',proposed));
 RETURN jsonb_build_object('id',c.id,'name',c.name,'slug',c.slug,'parent_id',c.parent_id,'active',c.active);
END $$;
CREATE FUNCTION admin_category_supervision(a uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF NOT is_active_role(a,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name,x.id),'[]'::jsonb) FROM (
 SELECT c.id,c.name,c.slug,c.parent_id,c.active,c.seller_created_at,s.business_name AS creator_name,
 (SELECT count(*) FROM products p WHERE p.category_id=c.id) AS product_count
 FROM categories c LEFT JOIN seller_profiles s ON s.id=c.created_by_seller_id) x);
END $$;
REVOKE ALL ON FUNCTION seller_create_category(uuid,text,uuid),admin_category_supervision(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION seller_create_category(uuid,text,uuid),admin_category_supervision(uuid) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(17,'Direct seller category creation and retirement of category requests');
COMMIT;
