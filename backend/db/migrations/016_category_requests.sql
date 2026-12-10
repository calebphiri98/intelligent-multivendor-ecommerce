-- V016: controlled seller category proposals, decisions and automatic category slugs.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=15) THEN RAISE EXCEPTION 'Migration 15 required'; END IF;
END $$;
CREATE FUNCTION category_slug(n text) RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT btrim(regexp_replace(lower(btrim(n)),'[^a-z0-9]+','-','g'),'-');
$$;
CREATE FUNCTION category_name_key(n text) RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT coalesce(nullif(category_slug(n),''),lower(regexp_replace(btrim(n),'[[:space:]]+',' ','g')));
$$;
CREATE TABLE category_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seller_id uuid NOT NULL REFERENCES seller_profiles(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
 slug text NOT NULL CHECK(length(slug) BETWEEN 1 AND 100 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 parent_id uuid REFERENCES categories(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz,
 review_note text CHECK(length(btrim(review_note)) BETWEEN 1 AND 1000),
 approved_category_id uuid REFERENCES categories(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_note IS NULL AND approved_category_id IS NULL) OR
 (status='approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_note IS NOT NULL AND approved_category_id IS NOT NULL) OR
 (status='rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_note IS NOT NULL AND approved_category_id IS NULL))
);
CREATE INDEX category_requests_seller_idx ON category_requests(seller_id,created_at DESC,id DESC);
CREATE INDEX category_requests_status_idx ON category_requests(status,created_at DESC,id DESC);
CREATE OR REPLACE FUNCTION manage_category(p_actor uuid,p_id uuid,p_body jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE c marketplace.categories%ROWTYPE; parent uuid; proposed_slug text;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 LOCK TABLE marketplace.categories IN SHARE ROW EXCLUSIVE MODE;
 IF p_id IS NULL THEN
  parent:=(p_body->>'parentId')::uuid;
  IF parent IS NOT NULL AND NOT EXISTS(SELECT 1 FROM marketplace.categories WHERE id=parent AND active) THEN RAISE EXCEPTION 'Parent unavailable' USING ERRCODE='23514'; END IF;
  proposed_slug:=coalesce(p_body->>'slug',marketplace.category_slug(p_body->>'name'));
  IF p_body->>'name' IS NULL OR length(btrim(p_body->>'name')) NOT BETWEEN 1 AND 100 OR proposed_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(proposed_slug)>100 OR proposed_slug IS NULL THEN RAISE EXCEPTION 'Invalid category' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM marketplace.categories x WHERE x.parent_id IS NOT DISTINCT FROM parent AND marketplace.category_name_key(x.name)=marketplace.category_name_key(p_body->>'name')) THEN RAISE EXCEPTION 'Category already exists' USING ERRCODE='23505'; END IF;
  INSERT INTO marketplace.categories(name,slug,parent_id) VALUES(btrim(p_body->>'name'),proposed_slug,parent) RETURNING * INTO c;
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
 INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,CASE WHEN p_id IS NULL THEN 'category_created' ELSE 'category_updated' END,'category',c.id::text,jsonb_build_object('active',c.active));
 RETURN to_jsonb(c);
END $$;

CREATE FUNCTION category_request_open(a uuid,n text,parent uuid,why text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE sid uuid; proposed text; r category_requests%ROWTYPE;
BEGIN
 sid:=catalogue_seller(a);
 IF n IS NULL OR length(btrim(n)) NOT BETWEEN 1 AND 100 OR why IS NULL OR length(btrim(why)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 proposed:=category_slug(n);
 IF proposed='' OR length(proposed)>100 THEN RAISE EXCEPTION 'Category name must contain letters or digits' USING ERRCODE='22023'; END IF;
 -- Match the lock ordering in manage_category and review. Requests are low-volume administrative records.
 LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE category_requests IN SHARE ROW EXCLUSIVE MODE;
 IF parent IS NOT NULL AND NOT EXISTS(SELECT 1 FROM categories WHERE id=parent AND active) THEN RAISE EXCEPTION 'Parent unavailable' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM categories c WHERE (c.parent_id IS NOT DISTINCT FROM parent AND category_name_key(c.name)=category_name_key(n)) OR c.slug=proposed) THEN RAISE EXCEPTION 'Category already exists' USING ERRCODE='23505'; END IF;
 IF EXISTS(SELECT 1 FROM category_requests q WHERE q.seller_id=sid AND q.status='pending' AND q.slug=proposed) THEN RAISE EXCEPTION 'Request already pending' USING ERRCODE='23505'; END IF;
 IF (SELECT count(*) FROM category_requests WHERE seller_id=sid AND created_at>=now()-interval '24 hours')>=10 OR (SELECT count(*) FROM category_requests WHERE seller_id=sid AND status='pending')>=20 THEN RAISE EXCEPTION 'Request limit reached' USING ERRCODE='54000'; END IF;
 INSERT INTO category_requests(seller_id,name,slug,parent_id,reason) VALUES(sid,btrim(n),proposed,parent,btrim(why)) RETURNING * INTO r;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(a,'category_requested','category_request',r.id::text,jsonb_build_object('slug',r.slug));
 PERFORM notify_admins('category_request','New category request','A seller has proposed a category.','category_request',r.id,NULL);
 RETURN to_jsonb(r);
END $$;
CREATE FUNCTION category_request_list(a uuid,admin_view boolean,st text,lim integer,offst integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE sid uuid; result jsonb;
BEGIN
 IF admin_view IS TRUE THEN
  IF NOT is_active_role(a,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 ELSIF admin_view IS FALSE THEN sid:=catalogue_seller(a);
 ELSE RAISE EXCEPTION 'Invalid view' USING ERRCODE='22023'; END IF;
 IF (st IS NOT NULL AND st NOT IN ('pending','approved','rejected')) OR lim IS NULL OR lim NOT BETWEEN 1 AND 51 OR offst IS NULL OR offst NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid filters' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC,t.id DESC),'[]'::jsonb) INTO result FROM (
 SELECT q.id,q.name,q.slug,q.parent_id,p.name AS parent_name,q.reason,q.status,q.review_note,q.reviewed_at,q.approved_category_id,c.name AS approved_category_name,q.created_at,s.business_name
 FROM category_requests q JOIN seller_profiles s ON s.id=q.seller_id LEFT JOIN categories p ON p.id=q.parent_id LEFT JOIN categories c ON c.id=q.approved_category_id
 WHERE (admin_view OR q.seller_id=sid) AND (st IS NULL OR q.status=st) ORDER BY q.created_at DESC,q.id DESC LIMIT lim OFFSET offst) t;
 RETURN result;
END $$;
CREATE FUNCTION category_request_decide(a uuid,rid uuid,expected text,decision text,note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE r category_requests%ROWTYPE; cid uuid; recipient uuid; matches integer;
BEGIN
 IF NOT is_active_role(a,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF expected IS DISTINCT FROM 'pending' OR decision IS NULL OR decision NOT IN ('approved','rejected') OR note IS NULL OR length(btrim(note)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE category_requests IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO r FROM category_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Request not found' USING ERRCODE='P0002'; END IF;
 IF r.status<>expected THEN RAISE EXCEPTION 'Request already reviewed' USING ERRCODE='23514'; END IF;
 IF decision='approved' THEN
  IF r.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM categories WHERE id=r.parent_id AND active) THEN RAISE EXCEPTION 'Parent unavailable' USING ERRCODE='23514'; END IF;
  SELECT count(*) INTO matches FROM categories c WHERE c.parent_id IS NOT DISTINCT FROM r.parent_id AND category_name_key(c.name)=category_name_key(r.name);
  IF matches>1 THEN RAISE EXCEPTION 'Ambiguous category' USING ERRCODE='23514'; END IF;
  IF matches=1 THEN
   SELECT id INTO cid FROM categories c WHERE c.parent_id IS NOT DISTINCT FROM r.parent_id AND category_name_key(c.name)=category_name_key(r.name) AND c.active;
   IF cid IS NULL THEN RAISE EXCEPTION 'Matching category inactive' USING ERRCODE='23514'; END IF;
  ELSE
   cid:=(manage_category(a,NULL,jsonb_build_object('name',r.name,'slug',r.slug,'parentId',r.parent_id))->>'id')::uuid;
  END IF;
 END IF;
 UPDATE category_requests SET status=decision,reviewed_by=a,reviewed_at=now(),review_note=btrim(note),approved_category_id=cid WHERE id=rid RETURNING * INTO r;
 SELECT user_id INTO recipient FROM seller_profiles WHERE id=r.seller_id;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(a,'category_request_'||decision,'category_request',r.id::text,jsonb_build_object('reason',r.review_note,'categoryId',cid));
 PERFORM notify_user(recipient,'category_request_status','Category request updated','Your category request is now '||decision||'.','category_request',r.id,NULL);
 RETURN to_jsonb(r);
END $$;
REVOKE ALL ON category_requests FROM PUBLIC,marketplace_api;
REVOKE ALL ON FUNCTION category_slug(text),category_name_key(text),category_request_open(uuid,text,uuid,text),category_request_list(uuid,boolean,text,integer,integer),category_request_decide(uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION category_request_open(uuid,text,uuid,text),category_request_list(uuid,boolean,text,integer,integer),category_request_decide(uuid,uuid,text,text,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(16,'Seller category requests, audited review, notifications and automatic slugs');
COMMIT;
