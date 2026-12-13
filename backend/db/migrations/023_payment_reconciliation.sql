BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=22) THEN RAISE EXCEPTION 'Migration 22 required'; END IF;
END $$;
CREATE INDEX paychangu_pending_reconcile_idx ON payments(merchant_tag,provider_mode,id)
 WHERE method_code='paychangu' AND status='pending' AND provider_reference IS NOT NULL;
-- Only list already initiated payments. No new payment attempts, no stock changes.
CREATE FUNCTION paychangu_reconciliation_queue(p_actor uuid,p_merchant text,p_mode text,p_after uuid,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF is_active_role(p_actor,'admin') IS DISTINCT FROM true THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF p_merchant IS NULL OR p_merchant !~ '^[A-Za-z0-9_-]{1,80}$' OR p_mode IS NULL OR p_mode NOT IN ('test','live') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Invalid queue parameters' USING ERRCODE='22023'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'orderId',q.order_id,'mode',q.provider_mode,'status',q.status,'amount',q.amount::text,'currency','MWK','hasCheckoutLink',q.checkout_url IS NOT NULL) ORDER BY q.id),'[]'::jsonb)
 FROM (SELECT id,order_id,provider_mode,status,amount,checkout_url FROM payments WHERE method_code='paychangu' AND status='pending' AND provider_reference IS NOT NULL AND merchant_tag=p_merchant AND provider_mode=p_mode AND (p_after IS NULL OR id>p_after) ORDER BY id LIMIT p_limit+1) q);
END $$;
REVOKE ALL ON FUNCTION paychangu_reconciliation_queue(uuid,text,text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION paychangu_reconciliation_queue(uuid,text,text,uuid,integer) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(23,'Bounded administrator payment reconciliation queue');
COMMIT;
