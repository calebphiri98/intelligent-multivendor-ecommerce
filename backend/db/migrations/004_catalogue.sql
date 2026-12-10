-- V004: product catalogue, category management, moderation and SKU foundation.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=3) THEN RAISE EXCEPTION 'Migration 3 required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='marketplace_api' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Restricted API role required'; END IF;
END $$;
CREATE FUNCTION catalogue_seller(p_actor uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE sid uuid;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'seller') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 SELECT id INTO sid FROM marketplace.seller_profiles WHERE user_id=p_actor AND status='approved' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Approved seller required' USING ERRCODE='42501'; END IF;
 RETURN sid;
END $$;
CREATE FUNCTION manage_category(p_actor uuid,p_id uuid,p_body jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE c marketplace.categories%ROWTYPE; parent uuid;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 LOCK TABLE marketplace.categories IN SHARE ROW EXCLUSIVE MODE;
 IF p_id IS NULL THEN
  parent:=(p_body->>'parentId')::uuid;
  IF parent IS NOT NULL AND NOT EXISTS(SELECT 1 FROM marketplace.categories WHERE id=parent AND active) THEN RAISE EXCEPTION 'Parent unavailable' USING ERRCODE='23514'; END IF;
  IF length(btrim(p_body->>'name')) NOT BETWEEN 1 AND 100 OR (p_body->>'slug') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(p_body->>'slug')>100 THEN RAISE EXCEPTION 'Invalid category' USING ERRCODE='22023'; END IF;
  INSERT INTO marketplace.categories(name,slug,parent_id) VALUES(btrim(p_body->>'name'),p_body->>'slug',parent) RETURNING * INTO c;
 ELSE
  SELECT * INTO c FROM marketplace.categories WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Category not found' USING ERRCODE='P0002'; END IF;
  IF p_body?'name' THEN c.name:=btrim(p_body->>'name'); END IF;
  IF p_body?'active' THEN c.active:=(p_body->>'active')::boolean; END IF;
  IF c.name IS NULL OR length(c.name) NOT BETWEEN 1 AND 100 OR c.active IS NULL THEN RAISE EXCEPTION 'Invalid category' USING ERRCODE='22023'; END IF;
  IF NOT c.active AND EXISTS(SELECT 1 FROM marketplace.categories WHERE parent_id=c.id AND active) THEN RAISE EXCEPTION 'Deactivate child categories first' USING ERRCODE='23514'; END IF;
  IF c.active AND c.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM marketplace.categories WHERE id=c.parent_id AND active) THEN RAISE EXCEPTION 'Parent inactive' USING ERRCODE='23514'; END IF;
  UPDATE marketplace.categories SET name=c.name,active=c.active WHERE id=p_id RETURNING * INTO c;
 END IF;
 INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,CASE WHEN p_id IS NULL THEN 'category_created' ELSE 'category_updated' END,'category',c.id::text,jsonb_build_object('active',c.active));
 RETURN to_jsonb(c);
END $$;
CREATE FUNCTION catalogue_product_json(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace AS $$
 SELECT to_jsonb(p)-'search_document'||jsonb_build_object('skus',coalesce((SELECT jsonb_agg(to_jsonb(k)||jsonb_build_object('price',k.price::text,'sale_price',k.sale_price::text) ORDER BY k.created_at,k.id) FROM marketplace.product_skus k WHERE k.product_id=p.id),'[]'::jsonb),'images',coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.position) FROM marketplace.product_images i WHERE i.product_id=p.id),'[]'::jsonb)) FROM marketplace.products p WHERE p.id=p_id;
$$;
CREATE FUNCTION manage_product(p_actor uuid,p_id uuid,p_action text,p_body jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE sid uuid; p marketplace.products%ROWTYPE; k jsonb; old_status marketplace.listing_state; note text;
BEGIN
 IF p_action NOT IN ('create','edit','submit','archive','approve','reject','remove') OR p_action IS NULL THEN RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 IF p_action IN ('approve','reject','remove') THEN
  IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 ELSE sid:=marketplace.catalogue_seller(p_actor); END IF;
 IF p_action='create' THEN
  IF p_id IS NOT NULL THEN RAISE EXCEPTION 'Invalid ID' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM marketplace.categories WHERE id=(p_body->>'categoryId')::uuid AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Category unavailable' USING ERRCODE='23514'; END IF;
  INSERT INTO marketplace.products(seller_id,category_id,name,slug,description,brand,attributes) VALUES(sid,(p_body->>'categoryId')::uuid,btrim(p_body->>'name'),p_body->>'slug',coalesce(p_body->>'description',''),p_body->>'brand',coalesce(p_body->'attributes','{}')) RETURNING * INTO p;
  PERFORM set_config('marketplace.actor_id',p_actor::text,true); PERFORM set_config('marketplace.stock_reason','initial stock',true);
  IF jsonb_typeof(p_body->'skus') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body->'skus') NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid SKUs' USING ERRCODE='22023'; END IF;
  FOR k IN SELECT value FROM jsonb_array_elements(p_body->'skus') LOOP
   INSERT INTO marketplace.product_skus(product_id,sku_code,label,options,price,sale_price,stock) VALUES(p.id,k->>'skuCode',k->>'label',coalesce(k->'options','{}'),(k->>'price')::numeric,(k->>'salePrice')::numeric,(k->>'stock')::integer);
  END LOOP;
  PERFORM set_config('marketplace.actor_id','',true); PERFORM set_config('marketplace.stock_reason','',true);
 ELSE
  SELECT * INTO p FROM marketplace.products WHERE id=p_id AND (sid IS NULL OR seller_id=sid) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
  old_status:=p.status;
  IF p.status='archived' THEN RAISE EXCEPTION 'Archived product' USING ERRCODE='23514'; END IF;
  IF p_action='edit' THEN
   IF p_body?'categoryId' THEN p.category_id:=(p_body->>'categoryId')::uuid; END IF;
   PERFORM 1 FROM marketplace.categories WHERE id=p.category_id AND active FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Category unavailable' USING ERRCODE='23514'; END IF;
   UPDATE marketplace.products SET category_id=p.category_id,name=CASE WHEN p_body?'name' THEN btrim(p_body->>'name') ELSE p.name END,description=CASE WHEN p_body?'description' THEN p_body->>'description' ELSE p.description END,brand=CASE WHEN p_body?'brand' THEN p_body->>'brand' ELSE p.brand END,attributes=CASE WHEN p_body?'attributes' THEN p_body->'attributes' ELSE p.attributes END,status='draft',reviewed_at=NULL,reviewed_by=NULL,moderation_note=NULL WHERE id=p.id;
  ELSIF p_action='submit' THEN
   IF p.status NOT IN ('draft','rejected') THEN RAISE EXCEPTION 'Invalid submission' USING ERRCODE='23514'; END IF;
   PERFORM 1 FROM marketplace.categories WHERE id=p.category_id AND active FOR SHARE;
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM marketplace.product_skus WHERE product_id=p.id AND active) THEN RAISE EXCEPTION 'No eligible SKU or category' USING ERRCODE='23514'; END IF;
   UPDATE marketplace.products SET status='pending',reviewed_at=NULL,reviewed_by=NULL,moderation_note=NULL WHERE id=p.id;
  ELSIF p_action='archive' THEN UPDATE marketplace.products SET status='archived' WHERE id=p.id;
  ELSIF p_action='remove' THEN
   note:=nullif(btrim(p_body->>'reason'),'');
   IF note IS NULL OR length(note)>1000 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='22023'; END IF;
   UPDATE marketplace.products SET status='archived',reviewed_by=p_actor,reviewed_at=now(),moderation_note=note WHERE id=p.id;
  ELSE
   IF p.status<>'pending' THEN RAISE EXCEPTION 'Only pending products can be reviewed' USING ERRCODE='23514'; END IF;
   IF EXISTS(SELECT 1 FROM marketplace.seller_profiles WHERE id=p.seller_id AND user_id=p_actor) THEN RAISE EXCEPTION 'Self review prohibited' USING ERRCODE='42501'; END IF;
   note:=nullif(btrim(p_body->>'reason'),'');
   IF p_action='reject' AND note IS NULL OR length(note)>1000 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='22023'; END IF;
   IF p_action='approve' THEN
    PERFORM 1 FROM marketplace.seller_profiles s JOIN marketplace.users u ON u.id=s.user_id JOIN marketplace.categories c ON c.id=p.category_id WHERE s.id=p.seller_id AND s.status='approved' AND u.status='active' AND c.active FOR SHARE OF s,u,c;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM marketplace.product_skus WHERE product_id=p.id AND active) THEN RAISE EXCEPTION 'Product ineligible' USING ERRCODE='23514'; END IF;
   END IF;
   UPDATE marketplace.products SET status=CASE WHEN p_action='approve' THEN 'published'::marketplace.listing_state ELSE 'rejected'::marketplace.listing_state END,reviewed_by=p_actor,reviewed_at=now(),moderation_note=note WHERE id=p.id;
  END IF;
 END IF;
 INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,'product_'||p_action,'product',p.id::text,jsonb_build_object('previous_status',old_status,'reason',note));
 RETURN marketplace.catalogue_product_json(p.id);
END $$;
CREATE FUNCTION catalogue_private(p_actor uuid,p_id uuid,p_admin boolean,p_status text,p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE sid uuid; result jsonb;
BEGIN
 IF p_admin THEN
  IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT marketplace.is_active_role(p_actor,'seller') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
  SELECT id INTO sid FROM marketplace.seller_profiles WHERE user_id=p_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_id IS NOT NULL THEN
  SELECT marketplace.catalogue_product_json(id) INTO result FROM marketplace.products WHERE id=p_id AND (p_admin OR seller_id=sid);
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
  RETURN result;
 END IF;
 IF p_limit NOT BETWEEN 1 AND 101 OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(item ORDER BY created_at DESC,id DESC),'[]'::jsonb) INTO result FROM (SELECT id,created_at,marketplace.catalogue_product_json(id) AS item FROM marketplace.products WHERE (p_admin OR seller_id=sid) AND (p_status IS NULL OR status::text=p_status) ORDER BY created_at DESC,id DESC LIMIT p_limit OFFSET p_offset) q;
 RETURN result;
END $$;
-- Public projections intentionally exclude seller-private and moderation fields.
CREATE VIEW public_catalogue_products AS SELECT id,seller_id,category_id,name,slug,description,brand,attributes,created_at,business_name,min_price,available_stock,search_document FROM v_catalogue;
CREATE VIEW public_catalogue_skus AS SELECT k.id,k.product_id,k.sku_code,k.label,k.options,k.price,k.sale_price,k.stock FROM product_skus k JOIN v_catalogue v ON v.id=k.product_id WHERE k.active;
CREATE VIEW public_catalogue_images AS SELECT i.id,i.product_id,i.object_key,i.alt_text,i.position FROM product_images i JOIN v_catalogue v ON v.id=i.product_id;
GRANT SELECT ON categories,public_catalogue_products,public_catalogue_skus,public_catalogue_images TO marketplace_api;
REVOKE ALL ON FUNCTION catalogue_seller(uuid),manage_category(uuid,uuid,jsonb),catalogue_product_json(uuid),manage_product(uuid,uuid,text,jsonb),catalogue_private(uuid,uuid,boolean,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION manage_category(uuid,uuid,jsonb),manage_product(uuid,uuid,text,jsonb),catalogue_private(uuid,uuid,boolean,text,integer,integer) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(4,'Catalogue, categories, SKU creation and audited product moderation');
COMMIT;
