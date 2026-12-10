-- V003: controlled seller lifecycle. Run as migration owner, once.
BEGIN;
SET LOCAL search_path = marketplace, pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version=2) THEN RAISE EXCEPTION 'Migration 2 required'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='marketplace_api' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Restricted API role required'; END IF;
END $$;
CREATE INDEX seller_profiles_status_created_idx ON seller_profiles(status,created_at DESC,id DESC);
-- The actor UUID comes from authenticated server middleware, never the request body.
-- Functions run under the migration owner, with a fixed search_path and narrow grants.
CREATE FUNCTION update_own_seller(p_actor uuid,p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE s marketplace.seller_profiles%ROWTYPE;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'seller') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF p_patch IS NULL OR jsonb_typeof(p_patch)<>'object' OR p_patch='{}'::jsonb OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('business_name','description','district','contact_phone','contact_email','location_details')) THEN RAISE EXCEPTION 'Invalid patch' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(p_patch) e WHERE jsonb_typeof(e.value) NOT IN ('string','null')) THEN RAISE EXCEPTION 'Invalid patch value' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM marketplace.seller_profiles WHERE user_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Seller not found' USING ERRCODE='P0002'; END IF;
 IF s.status='suspended' THEN RAISE EXCEPTION 'Seller suspended' USING ERRCODE='42501'; END IF;
 s.business_name:=CASE WHEN p_patch?'business_name' THEN btrim(p_patch->>'business_name') ELSE s.business_name END;
 s.description:=CASE WHEN p_patch?'description' THEN btrim(p_patch->>'description') ELSE s.description END;
 s.district:=CASE WHEN p_patch?'district' THEN btrim(p_patch->>'district') ELSE s.district END;
 s.contact_phone:=CASE WHEN p_patch?'contact_phone' THEN btrim(p_patch->>'contact_phone') ELSE s.contact_phone END;
 s.contact_email:=CASE WHEN p_patch?'contact_email' THEN lower(btrim(p_patch->>'contact_email')) ELSE s.contact_email END;
 s.location_details:=CASE WHEN p_patch?'location_details' THEN btrim(p_patch->>'location_details') ELSE s.location_details END;
 IF s.business_name IS NULL OR length(s.business_name) NOT BETWEEN 1 AND 160 OR s.description IS NULL OR length(s.description)>2000 OR s.district IS NULL OR length(s.district) NOT BETWEEN 1 AND 100 OR length(s.contact_phone)>32 OR length(s.contact_email)>254 OR (s.contact_email IS NOT NULL AND s.contact_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') OR length(s.location_details)>500 THEN RAISE EXCEPTION 'Invalid profile' USING ERRCODE='22023'; END IF;
 UPDATE marketplace.seller_profiles SET business_name=s.business_name,description=s.description,district=s.district,contact_phone=s.contact_phone,contact_email=s.contact_email,location_details=s.location_details WHERE id=s.id RETURNING * INTO s;
 RETURN to_jsonb(s)-'role_code';
END $$;
CREATE FUNCTION transition_seller(p_actor uuid,p_seller uuid,p_action text,p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE s marketplace.seller_profiles%ROWTYPE; old_state marketplace.seller_state; new_state marketplace.seller_state; note text;
BEGIN
 IF p_action='resubmit' THEN
  IF NOT marketplace.is_active_role(p_actor,'seller') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT marketplace.is_active_role(p_actor,'admin') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('approve','reject','suspend','reactivate','resubmit') THEN RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 note:=nullif(btrim(p_reason),'');
 IF length(note)>1000 OR (p_action IN ('reject','suspend') AND note IS NULL) THEN RAISE EXCEPTION 'Invalid reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM marketplace.seller_profiles WHERE id=p_seller FOR UPDATE;
 IF NOT FOUND OR (p_action='resubmit' AND s.user_id<>p_actor) THEN RAISE EXCEPTION 'Seller not found' USING ERRCODE='P0002'; END IF;
 old_state:=s.status;
 IF p_action='approve' AND old_state='pending' THEN new_state:='approved';
 ELSIF p_action='reject' AND old_state='pending' THEN new_state:='rejected';
 ELSIF p_action='suspend' AND old_state='approved' THEN new_state:='suspended';
 ELSIF p_action='reactivate' AND old_state='suspended' THEN new_state:='approved';
 ELSIF p_action='resubmit' AND old_state='rejected' THEN new_state:='pending';
 ELSE RAISE EXCEPTION 'Invalid seller transition' USING ERRCODE='23514'; END IF;
 IF new_state='approved' AND NOT marketplace.is_active_role(s.user_id,'seller') THEN RAISE EXCEPTION 'Seller account inactive' USING ERRCODE='23514'; END IF;
 IF p_actor=s.user_id AND p_action<>'resubmit' THEN RAISE EXCEPTION 'Self review prohibited' USING ERRCODE='42501'; END IF;
 UPDATE marketplace.seller_profiles SET status=new_state,reviewed_by=CASE WHEN p_action='resubmit' THEN NULL ELSE p_actor END,reviewed_at=CASE WHEN p_action='resubmit' THEN NULL ELSE now() END,review_note=CASE WHEN p_action='resubmit' THEN NULL ELSE note END WHERE id=s.id RETURNING * INTO s;
 INSERT INTO marketplace.audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(p_actor,'seller_'||p_action,'seller',s.id::text,jsonb_build_object('from',old_state,'to',new_state,'reason',note));
 RETURN to_jsonb(s)-'role_code';
END $$;
CREATE FUNCTION seller_dashboard(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE sid uuid; result jsonb;
BEGIN
 IF NOT marketplace.is_active_role(p_actor,'seller') THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 SELECT id INTO sid FROM marketplace.seller_profiles WHERE user_id=p_actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'Seller not found' USING ERRCODE='P0002'; END IF;
 SELECT jsonb_build_object('seller_id',sid,'product_count',(SELECT count(*) FROM marketplace.products WHERE seller_id=sid AND status<>'archived'),'published_product_count',(SELECT count(*) FROM marketplace.v_catalogue WHERE seller_id=sid),'seller_order_count',coalesce(v.seller_order_count,0),'delivered_count',coalesce(v.delivered_count,0),'delivered_order_value',coalesce(v.delivered_order_value,0)::text,'currency','MWK') INTO result FROM (SELECT sid AS id) q LEFT JOIN marketplace.v_seller_sales v ON v.seller_id=q.id;
 RETURN result;
END $$;
-- No direct write grants on seller_profiles or audit_logs; no grants on underlying commerce tables.
REVOKE ALL ON FUNCTION update_own_seller(uuid,jsonb),transition_seller(uuid,uuid,text,text),seller_dashboard(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION update_own_seller(uuid,jsonb),transition_seller(uuid,uuid,text,text),seller_dashboard(uuid) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(3,'Seller profile management and audited approval lifecycle');
COMMIT;
