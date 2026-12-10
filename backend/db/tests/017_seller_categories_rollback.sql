BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE seller uuid; adm uuid; buyer uuid; created jsonb; cid uuid; nm text:='Test category '||substr(gen_random_uuid()::text,1,8); child uuid; i integer;
BEGIN
 SELECT u.id INTO seller FROM users u JOIN seller_profiles s ON s.user_id=u.id WHERE s.status='approved' AND is_active_role(u.id,'seller') AND (SELECT count(*) FROM categories c WHERE c.created_by_seller_id=s.id AND c.seller_created_at>=now()-interval '24 hours')<=8 LIMIT 1;
 SELECT id INTO adm FROM users WHERE is_active_role(id,'admin') LIMIT 1;
 SELECT id INTO buyer FROM users WHERE is_active_role(id,'buyer') LIMIT 1;
 IF seller IS NULL OR adm IS NULL OR buyer IS NULL THEN RAISE EXCEPTION 'Need active admin, buyer and approved seller with two remaining category slots'; END IF;
 created:=seller_create_category(seller,nm,NULL); cid:=(created->>'id')::uuid;
 IF created->>'slug'<>category_slug(nm) OR NOT EXISTS(SELECT 1 FROM categories WHERE id=cid AND active AND created_by_seller_id=(SELECT id FROM seller_profiles WHERE user_id=seller)) THEN RAISE EXCEPTION 'Category creation failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM audit_logs WHERE actor_id=seller AND action='category_created' AND entity_id=cid::text) THEN RAISE EXCEPTION 'Audit missing'; END IF;
 BEGIN PERFORM seller_create_category(seller,upper(nm),NULL); RAISE EXCEPTION 'Duplicate accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM seller_create_category(buyer,nm||' buyer',NULL); RAISE EXCEPTION 'Buyer allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM seller_create_category(adm,nm||' admin',NULL); RAISE EXCEPTION 'Admin allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM manage_category(adm,NULL,jsonb_build_object('name',nm||' admin')); RAISE EXCEPTION 'Legacy admin creation allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM manage_category(seller,cid,jsonb_build_object('active',false)); RAISE EXCEPTION 'Seller moderation allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 child:=(seller_create_category(seller,nm||' child',cid)->>'id')::uuid;
 BEGIN PERFORM manage_category(adm,cid,jsonb_build_object('active',false)); RAISE EXCEPTION 'Active child ignored'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM manage_category(adm,child,jsonb_build_object('active',false));
 PERFORM manage_category(adm,cid,jsonb_build_object('active',false));
 BEGIN PERFORM seller_create_category(seller,nm||' unavailable',cid); RAISE EXCEPTION 'Inactive parent accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(admin_category_supervision(adm)) j WHERE j->>'id'=cid::text AND j->>'creator_name' IS NOT NULL) THEN RAISE EXCEPTION 'Supervision missing creator'; END IF;
 IF has_function_privilege('marketplace_api','marketplace.category_request_open(uuid,text,uuid,text)','EXECUTE') OR has_function_privilege('marketplace_api','marketplace.category_request_decide(uuid,uuid,text,text,text)','EXECUTE') OR has_function_privilege('marketplace_api','marketplace.category_request_list(uuid,boolean,text,integer,integer)','EXECUTE') THEN RAISE EXCEPTION 'Legacy request access remains'; END IF;
 IF EXISTS(SELECT 1 FROM category_requests WHERE status='pending' AND retired_at IS NULL) THEN RAISE EXCEPTION 'Unretired pending requests'; END IF;
 RAISE NOTICE 'PASS: seller category creation, duplicates, permissions, hierarchy, audit, supervision and retired requests';
END $$;
ROLLBACK;
