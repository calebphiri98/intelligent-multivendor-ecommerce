BEGIN;
SET LOCAL search_path = pg_catalog, marketplace, pg_temp;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF (SELECT count(*) FROM marketplace.schema_migrations WHERE version BETWEEN 1 AND 23) <> 23
     OR EXISTS (SELECT 1 FROM marketplace.schema_migrations WHERE version >= 24) THEN
    RAISE EXCEPTION 'Expected marketplace migrations 1 through 23';
  END IF;
END $$;

-- Deferred constraints fire at commit, after the order function has returned.
-- Keep both checks inside the trigger. Never grant direct order table access to the API.
CREATE OR REPLACE FUNCTION marketplace.require_order_children() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
  IF TG_RELID = 'marketplace.orders'::regclass THEN
    IF NOT EXISTS (SELECT 1 FROM marketplace.seller_orders WHERE order_id=NEW.id) THEN
      RAISE EXCEPTION 'Order requires seller groups' USING ERRCODE='23514';
    END IF;
  ELSIF TG_RELID = 'marketplace.seller_orders'::regclass THEN
    IF NOT EXISTS (SELECT 1 FROM marketplace.order_items WHERE seller_order_id=NEW.id) THEN
      RAISE EXCEPTION 'Seller order requires items' USING ERRCODE='23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid order constraint' USING ERRCODE='42501';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION marketplace.require_order_children() FROM PUBLIC, marketplace_api;

-- Count only distinct currently eligible pairs, using the same views as the ML reader.
CREATE FUNCTION marketplace.recommendation_readiness(actor uuid, scope text, min_products integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, marketplace, pg_temp AS $$
BEGIN
  IF NOT is_active_role(actor, 'admin') THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501';
  END IF;
  IF scope IS NULL OR scope NOT IN ('test','live') OR min_products IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'Invalid readiness scope' USING ERRCODE='22023';
  END IF;
  RETURN (
    WITH pairs AS MATERIALIZED (
      SELECT buyer_id, product_id FROM ml_test_interactions WHERE scope='test' AND event_type='view'
      UNION
      SELECT buyer_id, product_id FROM ml_live_interactions WHERE scope='live' AND event_type='view'
    ), buyers AS (
      SELECT buyer_id, count(*) AS viewed FROM pairs GROUP BY buyer_id
    ), eligible AS (
      SELECT buyer_id FROM buyers WHERE viewed >= min_products
    ), products AS (
      SELECT product_id, count(*) AS audience FROM pairs JOIN eligible USING (buyer_id) GROUP BY product_id
    )
    SELECT jsonb_build_object(
      'buyersWithViews', (SELECT count(*) FROM buyers),
      'eligibleBuyers', (SELECT count(*) FROM eligible),
      'sharedProducts', count(*) FILTER (WHERE audience >= 2),
      'distinctPairs', coalesce(sum(audience), 0),
      'asOf', statement_timestamp()
    ) FROM products
  );
END $$;

-- Only ranked IDs cross this boundary. Do not expose an individual's activity or viewer counts.
CREATE FUNCTION marketplace.recommendation_popular(actor uuid, scope text)
RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, marketplace, pg_temp AS $$
BEGIN
  IF NOT is_active_role(actor, 'buyer') THEN
    RAISE EXCEPTION 'Buyer required' USING ERRCODE='42501';
  END IF;
  IF scope IS NULL OR scope NOT IN ('test','live') THEN
    RAISE EXCEPTION 'Invalid recommendation scope' USING ERRCODE='22023';
  END IF;
  RETURN ARRAY(
    WITH views AS (
      SELECT buyer_id, product_id FROM ml_test_interactions
       WHERE scope='test' AND event_type='view' AND occurred_at >= now() - interval '30 days'
      UNION ALL
      SELECT buyer_id, product_id FROM ml_live_interactions
       WHERE scope='live' AND event_type='view' AND occurred_at >= now() - interval '30 days'
    )
    SELECT v.product_id FROM views v JOIN public_catalogue_products p ON p.id=v.product_id
      WHERE p.available_stock > 0
      GROUP BY v.product_id HAVING count(DISTINCT v.buyer_id) >= 3
      ORDER BY count(DISTINCT v.buyer_id) DESC, v.product_id LIMIT 100
  );
END $$;

-- Hide only an isolated smoke-test category, without deleting products or order history.
CREATE FUNCTION marketplace.hide_sandbox_category(actor uuid, target uuid, expected_slug text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, marketplace, pg_temp AS $$
DECLARE
  c categories%ROWTYPE;
  suffix text;
BEGIN
  IF NOT is_active_role(actor, 'admin') THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501';
  END IF;
  LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO c FROM categories WHERE id=target FOR UPDATE;
  IF NOT FOUND OR NOT c.active OR c.slug IS DISTINCT FROM expected_slug OR
     c.slug !~ '^paychangu-test-[a-f0-9]{8}$' OR c.parent_id IS NOT NULL THEN
    RAISE EXCEPTION 'Category changed' USING ERRCODE='23514';
  END IF;
  suffix := right(c.slug, 8);
  -- Product creation and moves require a share lock on the active target category.
  PERFORM 1 FROM products WHERE category_id=target FOR UPDATE;
  IF c.name <> 'PayChangu test ' || suffix OR
     EXISTS (SELECT 1 FROM categories WHERE parent_id=target) OR
     (SELECT count(*) FROM products WHERE category_id=target) <> 1 OR
     NOT EXISTS (
       SELECT 1 FROM products p JOIN seller_profiles s ON s.id=p.seller_id
       JOIN users u ON u.id=s.user_id
       WHERE p.category_id=target AND p.name='Sandbox item ' || suffix
         AND s.business_name='PayChangu Test ' || suffix
         AND u.email='paychangu-seller-' || suffix || '-1@example.invalid'
         AND p.status='published'
     ) THEN
    RAISE EXCEPTION 'Sandbox identity or category contents changed' USING ERRCODE='23514';
  END IF;
  RETURN manage_category(actor, target, '{"active":false}'::jsonb);
END $$;

-- Buyer access changes only. Seller decisions retain their own workflow.
CREATE FUNCTION marketplace.admin_buyer_access(
  actor uuid, target uuid, decision text, explanation text, expected_version timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE
  old_state marketplace.account_state;
  new_state marketplace.account_state;
  version_time timestamptz;
BEGIN
  IF actor IS NULL OR target IS NULL OR actor=target OR NOT is_active_role(actor, 'admin') THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501';
  END IF;
  IF decision IS NULL OR decision NOT IN ('suspend','reactivate')
     OR explanation IS NULL OR length(btrim(explanation)) NOT BETWEEN 5 AND 500
     OR expected_version IS NULL THEN
    RAISE EXCEPTION 'Invalid access decision' USING ERRCODE='22023';
  END IF;
  SELECT status,updated_at INTO old_state,version_time FROM users WHERE id=target FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM buyer_profiles WHERE user_id=target)
     OR EXISTS(SELECT 1 FROM user_roles WHERE user_id=target AND role_code<>'buyer') THEN
    RAISE EXCEPTION 'Buyer unavailable' USING ERRCODE='P0002';
  END IF;
  IF version_time IS DISTINCT FROM expected_version THEN
    RAISE EXCEPTION 'Stale account' USING ERRCODE='23514';
  END IF;
  IF decision='suspend' AND old_state='active' THEN new_state:='suspended';
  ELSIF decision='reactivate' AND old_state='suspended' THEN new_state:='active';
  ELSE RAISE EXCEPTION 'Invalid account transition' USING ERRCODE='23514';
  END IF;
  UPDATE users SET status=new_state, updated_at=clock_timestamp() WHERE id=target;
  UPDATE auth_tokens SET revoked_at=clock_timestamp()
    WHERE user_id=target AND revoked_at IS NULL AND consumed_at IS NULL;
  INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details)
    VALUES(actor,'buyer_'||decision,'user',target::text,
      jsonb_build_object('from',old_state,'to',new_state,'reason',btrim(explanation)));
  RETURN jsonb_build_object('status', new_state);
END $$;
REVOKE ALL ON FUNCTION marketplace.admin_buyer_access(uuid,uuid,text,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.admin_buyer_access(uuid,uuid,text,text,timestamptz) TO marketplace_api;

REVOKE ALL ON FUNCTION marketplace.recommendation_readiness(uuid,text,integer),
  marketplace.recommendation_popular(uuid,text), marketplace.hide_sandbox_category(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION marketplace.recommendation_readiness(uuid,text,integer),
  marketplace.recommendation_popular(uuid,text), marketplace.hide_sandbox_category(uuid,uuid,text) TO marketplace_api;
INSERT INTO marketplace.schema_migrations(version,description)
VALUES (24,'AI readiness, buyer administration, catalogue review and deferred order checks');
COMMIT;
