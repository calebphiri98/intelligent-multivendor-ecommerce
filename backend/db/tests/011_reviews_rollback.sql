-- Development only: existing synthetic paid/delivered order. No new payments, rolls back.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE oid uuid:='df8da175-84c3-45fb-82b0-615020200bf0'; buyer uuid; item uuid; product uuid; outsider uuid; admin uuid; rid uuid; x jsonb; baseline bigint; visible boolean;
BEGIN
 SELECT o.buyer_id,i.id,i.product_id INTO STRICT buyer,item,product FROM orders o JOIN users u ON u.id=o.buyer_id JOIN seller_orders g ON g.order_id=o.id JOIN order_items i ON i.seller_order_id=g.id WHERE o.id=oid AND u.email LIKE 'paychangu-buyer-%@example.invalid' AND i.product_name LIKE 'Sandbox item %' AND g.status='delivered';
 IF NOT fulfilment_paid(oid,'test') OR EXISTS(SELECT 1 FROM product_reviews WHERE order_item_id=item) THEN RAISE EXCEPTION 'Expected eligible unreviewed synthetic order'; END IF;
 SELECT id INTO STRICT outsider FROM users WHERE email LIKE 'paychangu-buyer-%@example.invalid' AND id<>buyer AND is_active_role(id,'buyer') ORDER BY created_at DESC LIMIT 1;
 SELECT id INTO STRICT admin FROM users WHERE is_active_role(id,'admin') ORDER BY created_at LIMIT 1;
 visible:=EXISTS(SELECT 1 FROM public_catalogue_products WHERE id=product);
 IF visible THEN baseline:=(review_read(NULL,'public','test',product,NULL,20,0)->>'reviewCount')::bigint; END IF;
 BEGIN PERFORM review_write(outsider,'test',item,5,'Denied',false); RAISE EXCEPTION 'Isolation failed'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM review_write(buyer,'live',item,5,'Denied',false); RAISE EXCEPTION 'Mode guard failed'; EXCEPTION WHEN check_violation THEN NULL; END;
 x:=review_write(buyer,'test',item,5,'Synthetic review',false);rid:=(x->>'id')::uuid;
 IF x->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Expected pending'; END IF;
 BEGIN PERFORM review_write(buyer,'test',item,5,'Duplicate',false); RAISE EXCEPTION 'Duplicate guard failed'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM review_moderate(buyer,'test',rid,'pending','published','Denied'); RAISE EXCEPTION 'Role guard failed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF visible AND (review_read(NULL,'public','test',product,NULL,20,0)->>'reviewCount')::bigint<>baseline THEN RAISE EXCEPTION 'Pending leak'; END IF;
 PERFORM review_moderate(admin,'test',rid,'pending','published','Synthetic moderation');
 IF visible THEN
  x:=review_read(NULL,'public','test',product,NULL,20,0);
  IF (x->>'reviewCount')::bigint<>baseline+1 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(x->'items') AS a(v) WHERE v->>'id'=rid::text AND (v->>'rating')::int=5 AND NOT (v?'order_item_id')) THEN RAISE EXCEPTION 'Public review check failed'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(review_read(NULL,'public','live',product,NULL,20,0)->'items') AS a(v) WHERE v->>'id'=rid::text) THEN RAISE EXCEPTION 'Sandbox leaked to live'; END IF;
 END IF;
 x:=review_write(buyer,'test',item,4,'Edited synthetic review',true);
 IF x->>'status' IS DISTINCT FROM 'pending' OR (x->>'rating')::int<>4 THEN RAISE EXCEPTION 'Edit guard failed'; END IF;
 PERFORM review_moderate(admin,'test',rid,'pending','hidden','Synthetic moderation');
 IF visible AND (review_read(NULL,'public','test',product,NULL,20,0)->>'reviewCount')::bigint<>baseline THEN RAISE EXCEPTION 'Hidden leak'; END IF;
 IF NOT EXISTS(SELECT 1 FROM audit_logs WHERE entity_type='review' AND entity_id=rid::text AND action='review_moderated') THEN RAISE EXCEPTION 'Missing audit'; END IF;
 RAISE NOTICE 'PASS: review ownership, verified payment, uniqueness, moderation, edit, audit; public visibility tested: %',visible;
END $$;
SELECT 'PASS: review rollback checks' AS result;
ROLLBACK;
