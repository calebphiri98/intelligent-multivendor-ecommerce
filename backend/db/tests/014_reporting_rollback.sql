-- DEVELOPMENT ONLY. Existing paid sandbox order, plus an isolated seller rolled back at the end.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE a uuid; buyer uuid; seller_actor uuid; seller uuid; d date; m text; x jsonb; y jsonb; expected numeric; expected_orders bigint; empty_actor uuid:=gen_random_uuid(); suffix text:=gen_random_uuid()::text;
BEGIN
 SELECT id INTO STRICT a FROM users WHERE is_active_role(id,'admin') ORDER BY created_at LIMIT 1;
 SELECT o.buyer_id,sp.user_id,sp.id,(p.paid_at AT TIME ZONE 'Africa/Blantyre')::date INTO STRICT buyer,seller_actor,seller,d
 FROM orders o JOIN payments p ON p.order_id=o.id JOIN seller_orders so ON so.order_id=o.id JOIN seller_profiles sp ON sp.id=so.seller_id
 WHERE o.id='df8da175-84c3-45fb-82b0-615020200bf0' AND so.id='6f08b927-b9f2-49ef-a93a-e12d2b7eba5c' AND p.status='paid' AND p.provider_mode='test' AND p.amount=1000 AND EXISTS(SELECT 1 FROM payment_events e WHERE e.payment_id=p.id AND e.event_type='paychangu_verified' AND e.event_key=p.provider_reference);
 FOREACH m IN ARRAY ARRAY['test','live'] LOOP
  SELECT coalesce(sum(p.amount),0),count(DISTINCT p.order_id) INTO expected,expected_orders FROM payments p WHERE p.method_code='paychangu' AND p.provider_mode=m AND p.status='paid' AND (p.paid_at AT TIME ZONE 'Africa/Blantyre')::date=d AND EXISTS(SELECT 1 FROM payment_events e WHERE e.payment_id=p.id AND e.event_type='paychangu_verified' AND e.event_key=p.provider_reference);
  x:=reporting_summary(a,'admin',m,d,d,'day',5);
  IF (x#>>'{financial,amount}')::numeric IS DISTINCT FROM expected OR (x#>>'{financial,orders}')::bigint IS DISTINCT FROM expected_orders OR (x#>>'{salesTrend,0,amount}')::numeric IS DISTINCT FROM expected OR jsonb_array_length(x->'salesTrend')<>1 THEN RAISE EXCEPTION 'Admin aggregate or trend incorrect in %',m; END IF;
  IF m='test' AND expected<1000 THEN RAISE EXCEPTION 'Sandbox receipt missing'; END IF;
  SELECT coalesce(sum(t.total),0),count(DISTINCT t.order_id) INTO expected,expected_orders FROM v_seller_order_totals t JOIN payments p ON p.order_id=t.order_id WHERE t.seller_id=seller AND t.status<>'cancelled' AND p.method_code='paychangu' AND p.provider_mode=m AND p.status='paid' AND (p.paid_at AT TIME ZONE 'Africa/Blantyre')::date=d AND EXISTS(SELECT 1 FROM payment_events e WHERE e.payment_id=p.id AND e.event_type='paychangu_verified' AND e.event_key=p.provider_reference);
  y:=reporting_summary(seller_actor,'seller',m,d,d,'day',5);
  IF (y#>>'{financial,amount}')::numeric IS DISTINCT FROM expected OR (y#>>'{financial,orders}')::bigint IS DISTINCT FROM expected_orders OR y->'topSellers' IS DISTINCT FROM 'null'::jsonb OR y#>'{current,accountsByRole}' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Seller totals or scope incorrect in %',m; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(y->'topProducts') j JOIN products p ON p.id=(j->>'productId')::uuid WHERE p.seller_id<>seller) OR EXISTS(SELECT 1 FROM jsonb_array_elements(y#>'{current,lowStockItems}') j JOIN products p ON p.id=(j->>'productId')::uuid WHERE p.seller_id<>seller) THEN RAISE EXCEPTION 'Cross-seller data leaked'; END IF;
 END LOOP;
 INSERT INTO users(id,email,password_hash,full_name) VALUES(empty_actor,'report-'||suffix||'@example.invalid',repeat('x',64),'Synthetic reporting seller');
 INSERT INTO user_roles(user_id,role_code) VALUES(empty_actor,'seller');
 INSERT INTO seller_profiles(user_id,business_name,slug,district,status,reviewed_by,reviewed_at) VALUES(empty_actor,'Synthetic reporting seller','report-'||suffix,'Blantyre','approved',a,now());
 x:=reporting_summary(empty_actor,'seller','test',d,d+2,'day',5);
 IF (x#>>'{financial,amount}')::numeric IS DISTINCT FROM 0::numeric OR (x#>>'{financial,orders}')::bigint IS DISTINCT FROM 0::bigint OR jsonb_array_length(x->'topProducts')<>0 OR jsonb_array_length(x->'salesTrend')<>3 OR (x#>>'{current,lowStockCount}')::bigint IS DISTINCT FROM 0::bigint THEN RAISE EXCEPTION 'Empty seller not isolated'; END IF;
 BEGIN PERFORM reporting_summary(buyer,'admin','test',d,d,'day',5); RAISE EXCEPTION 'Buyer access allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM reporting_summary(empty_actor,'admin','test',d,d,'day',5); RAISE EXCEPTION 'Seller admin access allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM reporting_summary(a,'admin','test',d+1,d,'day',5); RAISE EXCEPTION 'Reversed range accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM reporting_summary(a,'admin','test',d,d+366,'day',5); RAISE EXCEPTION 'Excessive daily window accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM reporting_summary(a,'admin','invalid',d,d,'day',5); RAISE EXCEPTION 'Invalid mode accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF NOT has_function_privilege('marketplace_api','marketplace.reporting_summary(uuid,text,text,date,date,text,integer)','EXECUTE') THEN RAISE EXCEPTION 'Runtime permission missing'; END IF;
 RAISE NOTICE 'PASS: reporting totals, trends, mode isolation, seller isolation, access and filters';
END $$;
ROLLBACK;
