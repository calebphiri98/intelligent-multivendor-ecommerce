-- V002: authentication and least-privilege grants. Run once as schema owner.
BEGIN;
SET LOCAL search_path = marketplace, pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version=1) THEN RAISE EXCEPTION 'Migration 1 required'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='marketplace_api' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Restricted API role required'; END IF;
END $$;
ALTER TABLE auth_tokens DROP CONSTRAINT auth_tokens_purpose_check;
ALTER TABLE auth_tokens ADD COLUMN session_id uuid;
UPDATE auth_tokens SET session_id=gen_random_uuid(), revoked_at=coalesce(revoked_at,now()) WHERE purpose='refresh';
ALTER TABLE auth_tokens ADD CONSTRAINT auth_tokens_purpose_check CHECK(purpose IN ('access','refresh','password_reset','email_verification'));
ALTER TABLE auth_tokens ADD CONSTRAINT auth_session_shape CHECK ((purpose IN ('access','refresh')) = (session_id IS NOT NULL));
CREATE INDEX auth_tokens_session_idx ON auth_tokens(user_id,session_id) WHERE session_id IS NOT NULL;
CREATE FUNCTION register_marketplace_user(p_email text,p_hash text,p_name text,p_phone text,p_role text,p_business text,p_slug text,p_district text,p_description text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace AS $$
DECLARE uid uuid;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('buyer','seller') THEN RAISE EXCEPTION 'Invalid public registration role' USING ERRCODE='22023'; END IF;
 INSERT INTO marketplace.users(email,password_hash,full_name,phone) VALUES(p_email,p_hash,p_name,p_phone) RETURNING id INTO uid;
 INSERT INTO marketplace.user_roles(user_id,role_code) VALUES(uid,p_role);
 IF p_role='buyer' THEN
  INSERT INTO marketplace.buyer_profiles(user_id) VALUES(uid);
  INSERT INTO marketplace.carts(buyer_id) VALUES(uid);
 ELSE
  INSERT INTO marketplace.seller_profiles(user_id,business_name,slug,district,description,contact_phone,contact_email)
  VALUES(uid,p_business,p_slug,p_district,coalesce(p_description,''),p_phone,p_email);
 END IF;
 RETURN uid;
END $$;
REVOKE ALL ON FUNCTION register_marketplace_user(text,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_marketplace_user(text,text,text,text,text,text,text,text,text) TO marketplace_api;
GRANT SELECT ON users,user_roles,roles,buyer_profiles,seller_profiles TO marketplace_api;
GRANT UPDATE(full_name,phone,password_hash) ON users TO marketplace_api;
GRANT SELECT,INSERT ON auth_tokens TO marketplace_api;
GRANT UPDATE(consumed_at,revoked_at) ON auth_tokens TO marketplace_api;
-- No grants on user_roles writes, account state, seller approval or commerce tables.
INSERT INTO schema_migrations(version,description) VALUES(2,'Authentication sessions and restricted identity permissions');
COMMIT;
