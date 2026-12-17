-- Run on an isolated development database as the migration owner.
BEGIN;
SET LOCAL search_path=pg_catalog,marketplace,pg_temp;
DO $$
DECLARE
  b uuid;
  a uuid;
  current_version timestamptz;
  old_token text := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
BEGIN
  IF has_function_privilege('marketplace_api','marketplace.require_order_children()', 'EXECUTE')
    OR has_table_privilege('marketplace_api','marketplace.seller_orders','SELECT')
    OR has_table_privilege('marketplace_api','marketplace.order_items','SELECT')
    OR has_column_privilege('marketplace_api','marketplace.users','status','UPDATE')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='marketplace.require_order_children()'::regprocedure AND prosecdef)
  THEN RAISE EXCEPTION 'Unexpected role privileges'; END IF;
  INSERT INTO users(email,password_hash,full_name)
    VALUES('admin-'||gen_random_uuid()::text||'@example.invalid',repeat('x',64),'Disposable admin') RETURNING id INTO a;
  INSERT INTO user_roles(user_id,role_code) VALUES(a,'admin');
  b:=register_marketplace_user('buyer-'||gen_random_uuid()::text||'@example.invalid',repeat('x',64),'Disposable buyer',NULL,'buyer',NULL,NULL,NULL,NULL);
  BEGIN
    INSERT INTO orders(buyer_id,request_key) VALUES(b,gen_random_uuid());
    SET CONSTRAINTS marketplace.order_nonempty IMMEDIATE;
    RAISE EXCEPTION 'Accepted order without seller groups';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'Order requires seller groups' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM recommendation_readiness(b,'test',5);
    RAISE EXCEPTION 'Buyer saw administrative counts';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM recommendation_popular(a,'test');
    RAISE EXCEPTION 'Non-buyer accessed recommendations';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM hide_sandbox_category(b,gen_random_uuid(),'paychangu-test-01234567');
    RAISE EXCEPTION 'Buyer could hide a category';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM recommendation_readiness(a,'other',5);
    RAISE EXCEPTION 'Unknown data scope accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  INSERT INTO auth_tokens(user_id,purpose,session_id,token_hash,expires_at)
    VALUES(b,'refresh',gen_random_uuid(),old_token,now()+interval '5 minutes');
  SELECT updated_at INTO current_version FROM users WHERE id=b;
  BEGIN
    PERFORM admin_buyer_access(a,a,'suspend','Testing self protection',current_version);
    RAISE EXCEPTION 'Self-suspension accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO user_roles(user_id,role_code) VALUES(b,'admin');
    PERFORM admin_buyer_access(a,b,'suspend','Testing mixed roles',current_version);
    RAISE EXCEPTION 'Mixed-role user accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  PERFORM admin_buyer_access(a,b,'suspend','Testing suspension',current_version);
  IF is_active_role(b,'buyer') OR EXISTS(SELECT 1 FROM auth_tokens WHERE user_id=b AND revoked_at IS NULL)
    THEN RAISE EXCEPTION 'Suspension failed'; END IF;
  SELECT updated_at INTO current_version FROM users WHERE id=b;
  PERFORM admin_buyer_access(a,b,'reactivate','Testing restoration',current_version);
  IF NOT is_active_role(b,'buyer') OR EXISTS(SELECT 1 FROM auth_tokens WHERE user_id=b AND revoked_at IS NULL)
    OR (SELECT count(*) FROM audit_logs WHERE entity_id=b::text AND actor_id=a AND action IN ('buyer_suspend','buyer_reactivate'))<>2
    THEN RAISE EXCEPTION 'Access restoration, audit or session revocation failed'; END IF;
  RAISE NOTICE 'PASS: order constraint, role isolation, aggregation boundaries and buyer access';
END $$;
ROLLBACK;
