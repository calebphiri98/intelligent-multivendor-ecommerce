-- Development only. Run as migration owner, after V016. All test records rolled back.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE a uuid; s uuid; b uuid; other_s uuid; n text:='Category test '||gen_random_uuid()::text; x jsonb; rid uuid; cid uuid; r2 uuid;
BEGIN
 SELECT id INTO STRICT a FROM users WHERE is_active_role(id,'admin') ORDER BY created_at LIMIT 1;
 SELECT sp.user_id INTO STRICT s FROM seller_profiles sp WHERE sp.status='approved' AND is_active_role(sp.user_id,'seller') ORDER BY sp.id LIMIT 1;
 SELECT id INTO STRICT b FROM users WHERE is_active_role(id,'buyer') AND NOT is_active_role(id,'seller') ORDER BY created_at LIMIT 1;
 SELECT sp.user_id INTO other_s FROM seller_profiles sp WHERE sp.status='approved' AND sp.user_id<>s AND is_active_role(sp.user_id,'seller') ORDER BY sp.id LIMIT 1;
 BEGIN PERFORM category_request_open(b,n,NULL,'Test'); RAISE EXCEPTION 'Buyer restriction failed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=category_request_open(s,n,NULL,'Synthetic test');rid:=(x->>'id')::uuid;
 IF x->>'status'<>'pending' OR EXISTS(SELECT 1 FROM categories WHERE slug=category_slug(n)) THEN RAISE EXCEPTION 'Pending request published'; END IF;
 IF NOT EXISTS(SELECT 1 FROM notifications WHERE user_id=a AND entity_id=rid AND kind='category_request') THEN RAISE EXCEPTION 'Admin notification missing'; END IF;
 BEGIN PERFORM category_request_open(s,n,NULL,'Duplicate'); RAISE EXCEPTION 'Duplicate pending accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(category_request_list(s,false,NULL,51,0)) e WHERE e->>'id'=rid::text) THEN RAISE EXCEPTION 'Seller list missing request'; END IF;
 IF other_s IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(category_request_list(other_s,false,NULL,51,0)) e WHERE e->>'id'=rid::text) THEN RAISE EXCEPTION 'Cross seller leak'; END IF;
 BEGIN PERFORM category_request_decide(s,rid,'pending','approved','Forbidden'); RAISE EXCEPTION 'Seller approval allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=category_request_decide(a,rid,'pending','approved','Synthetic approval');cid:=(x->>'approved_category_id')::uuid;
 IF x->>'status'<>'approved' OR NOT EXISTS(SELECT 1 FROM categories WHERE id=cid AND active AND slug=category_slug(n)) THEN RAISE EXCEPTION 'Approval failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM notifications WHERE user_id=s AND entity_id=rid AND kind='category_request_status') THEN RAISE EXCEPTION 'Seller notification missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM audit_logs WHERE entity_id=rid::text AND action='category_request_approved') THEN RAISE EXCEPTION 'Audit missing'; END IF;
 BEGIN PERFORM category_request_decide(a,rid,'pending','rejected','Stale'); RAISE EXCEPTION 'Stale decision allowed'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM category_request_open(s,upper(n),NULL,'Duplicate category'); RAISE EXCEPTION 'Duplicate category allowed'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM manage_category(a,NULL,jsonb_build_object('name',upper(n),'slug','different-'||gen_random_uuid()::text)); RAISE EXCEPTION 'Duplicate direct create allowed'; EXCEPTION WHEN unique_violation THEN NULL; END;
 x:=category_request_open(s,n||' rejected',NULL,'Synthetic rejection');r2:=(x->>'id')::uuid;
 x:=category_request_decide(a,r2,'pending','rejected','Not appropriate');
 IF x->>'status'<>'rejected' OR EXISTS(SELECT 1 FROM categories WHERE slug=category_slug(n||' rejected')) THEN RAISE EXCEPTION 'Rejection failed'; END IF;
 x:=manage_category(a,NULL,jsonb_build_object('name',n||' direct'));
 IF x->>'slug' IS DISTINCT FROM category_slug(n||' direct') THEN RAISE EXCEPTION 'Automatic slug failed'; END IF;
 IF has_table_privilege('marketplace_api','marketplace.category_requests','SELECT') OR has_table_privilege('marketplace_api','marketplace.category_requests','INSERT') OR has_table_privilege('marketplace_api','marketplace.category_requests','UPDATE') THEN RAISE EXCEPTION 'Runtime direct table access'; END IF;
 RAISE NOTICE 'PASS: category request approval, rejection, duplicate handling, notification, audit, access and automatic slug';
END $$;
ROLLBACK;
