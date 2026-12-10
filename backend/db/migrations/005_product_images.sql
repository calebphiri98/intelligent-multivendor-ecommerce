-- V005: product image metadata and owner-controlled moderation.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=4) THEN RAISE EXCEPTION 'Migration 4 required'; END IF;
END $$;
CREATE FUNCTION manage_product_image(p_actor uuid,p_product uuid,p_action text,p_image uuid,p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE sid uuid; p marketplace.products%ROWTYPE; img marketplace.product_images%ROWTYPE; n integer; shift integer; ids uuid[]; out jsonb; note text;
BEGIN
 sid:=marketplace.catalogue_seller(p_actor);
 SELECT * INTO p FROM marketplace.products WHERE id=p_product AND seller_id=sid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
 IF p.status='archived' THEN RAISE EXCEPTION 'Archived product' USING ERRCODE='23514'; END IF;
 IF p_action NOT IN ('add','edit','order','delete') OR p_action IS NULL OR p_body IS NULL OR jsonb_typeof(p_body)<>'object' THEN RAISE EXCEPTION 'Invalid image operation' USING ERRCODE='22023'; END IF;
 IF p_action='add' THEN
  IF p_image IS NULL THEN RAISE EXCEPTION 'Image ID required' USING ERRCODE='22023'; END IF;
  SELECT count(*),coalesce(max(position),-1)+1 INTO n,shift FROM marketplace.product_images WHERE product_id=p.id;
  IF n>=8 THEN RAISE EXCEPTION 'Image limit reached' USING ERRCODE='23514'; END IF;
  INSERT INTO marketplace.product_images(id,product_id,object_key,position) VALUES(p_image,p.id,'products/'||p.id::text||'/'||p_image::text||'.webp',shift) RETURNING * INTO img;
  out:=to_jsonb(img);
 ELSIF p_action='order' THEN
  IF jsonb_typeof(p_body->'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body->'ids') NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'Invalid image order' USING ERRCODE='22023'; END IF;
  SELECT array_agg(value::uuid ORDER BY ord) INTO ids FROM jsonb_array_elements_text(p_body->'ids') WITH ORDINALITY AS j(value,ord);
  SELECT count(*),coalesce(max(position),0)+9 INTO n,shift FROM marketplace.product_images WHERE product_id=p.id;
  IF n<>cardinality(ids) OR n<>(SELECT count(DISTINCT x) FROM unnest(ids) AS t(x)) OR EXISTS(SELECT 1 FROM unnest(ids) AS t(x) WHERE NOT EXISTS(SELECT 1 FROM marketplace.product_images i WHERE i.id=x AND i.product_id=p.id)) THEN RAISE EXCEPTION 'Order must contain exactly the product images' USING ERRCODE='22023'; END IF;
  UPDATE marketplace.product_images SET position=position+shift WHERE product_id=p.id;
  UPDATE marketplace.product_images i SET position=(j.ord-1)::integer FROM unnest(ids) WITH ORDINALITY AS j(id,ord) WHERE i.id=j.id AND i.product_id=p.id;
  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.position),'[]'::jsonb) INTO out FROM marketplace.product_images i WHERE i.product_id=p.id;
 ELSE
  SELECT * INTO img FROM marketplace.product_images WHERE id=p_image AND product_id=p.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Image not found' USING ERRCODE='P0002'; END IF;
  IF p_action='edit' THEN
   note:=p_body->>'altText';
   IF note IS NULL OR length(note)>300 THEN RAISE EXCEPTION 'Invalid alternative text' USING ERRCODE='22023'; END IF;
   UPDATE marketplace.product_images SET alt_text=note WHERE id=img.id RETURNING * INTO img;
  ELSE
   DELETE FROM marketplace.product_images WHERE id=img.id;
  END IF;
  out:=to_jsonb(img);
 END IF;
 -- Images are moderated together with the product; edits require a fresh review.
 UPDATE marketplace.products SET status='draft',reviewed_at=NULL,reviewed_by=NULL,moderation_note=NULL WHERE id=p.id;
 INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,'product_image_'||p_action,'product',p.id::text,jsonb_build_object('image_id',p_image,'previous_status',p.status));
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION manage_product_image(uuid,uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION manage_product_image(uuid,uuid,text,uuid,jsonb) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(5,'Product image ownership, metadata and moderation');
COMMIT;
