-- Development Neon owner SQL editor only. Uses the EXISTING verified sandbox order.
-- Replace the UUID only if using a different synthetic pending order. Always rolls back.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE oid uuid:='REPLACE_WITH_SANDBOX_ORDER_UUID'; gid uuid; buyer uuid; seller uuid; outsider uuid; admin uuid; x jsonb;
BEGIN
 SELECT o.buyer_id,g.id,s.user_id INTO STRICT buyer,gid,seller FROM orders o JOIN users u ON u.id=o.buyer_id JOIN seller_orders g ON g.order_id=o.id JOIN seller_profiles s ON s.id=g.seller_id JOIN users su ON su.id=s.user_id WHERE o.id=oid AND u.email LIKE 'paychangu-buyer-%@example.invalid' AND su.email LIKE 'paychangu-seller-%@example.invalid' AND g.status='pending' AND g.fulfillment_method='delivery' AND s.status='approved';
 IF NOT fulfilment_paid(oid,'test') THEN RAISE EXCEPTION 'Verified sandbox payment required'; END IF;
 SELECT id INTO STRICT outsider FROM users WHERE email LIKE 'paychangu-buyer-%@example.invalid' AND id<>buyer AND is_active_role(id,'buyer') ORDER BY created_at DESC LIMIT 1;
 SELECT id INTO STRICT admin FROM users WHERE is_active_role(id,'admin') ORDER BY created_at LIMIT 1;
 BEGIN PERFORM read_fulfilment(outsider,'buyer',gid,'test'); RAISE EXCEPTION 'Isolation failed'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM change_fulfilment(seller,'seller',gid,'live','pending','confirmed',NULL,NULL,NULL); RAISE EXCEPTION 'Mode guard failed'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM change_fulfilment(seller,'seller',gid,'test','pending','ready',NULL,NULL,NULL); RAISE EXCEPTION 'Skipping failed'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM change_fulfilment(seller,'seller',gid,'test','pending','confirmed',NULL,NULL,NULL);
 BEGIN PERFORM change_fulfilment(seller,'seller',gid,'test','pending','confirmed',NULL,NULL,NULL); RAISE EXCEPTION 'Stale update guard failed'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM change_fulfilment(seller,'seller',gid,'test','confirmed','processing',NULL,NULL,NULL);
 PERFORM change_fulfilment(seller,'seller',gid,'test','processing','ready',NULL,NULL,NULL);
 BEGIN PERFORM change_fulfilment(buyer,'buyer',gid,'test','ready','delivered',NULL,NULL,NULL); RAISE EXCEPTION 'Premature delivery guard failed'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM change_fulfilment(seller,'seller',gid,'test','ready','dispatched',NULL,'Synthetic carrier','TEST-ONLY');
 BEGIN PERFORM change_fulfilment(seller,'seller',gid,'test','dispatched','delivered',NULL,NULL,NULL); RAISE EXCEPTION 'Seller receipt guard failed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=change_fulfilment(buyer,'buyer',gid,'test','dispatched','delivered',NULL,NULL,NULL);
 IF x->>'status' IS DISTINCT FROM 'delivered' OR x#>>'{shipment,delivered_at}' IS NULL THEN RAISE EXCEPTION 'Delivery persistence failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM order_status_history WHERE seller_order_id=gid AND to_status='delivered' AND changed_by=buyer) THEN RAISE EXCEPTION 'Audit missing'; END IF;
 IF (read_fulfilment(admin,'admin',gid,'test')->>'status') IS DISTINCT FROM 'delivered' THEN RAISE EXCEPTION 'Admin read failed'; END IF;
 RAISE NOTICE 'PASS: sandbox mode, isolation, seller lifecycle, buyer receipt, shipment and audit; rolling back';
END $$;
SELECT 'PASS: fulfilment rollback checks' AS result;
ROLLBACK;
