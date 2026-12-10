BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=13) THEN RAISE EXCEPTION 'Migration 13 required'; END IF; END $$;
CREATE INDEX reporting_paid_time_idx ON payments(provider_mode,paid_at,order_id) WHERE method_code='paychangu' AND status='paid';
CREATE FUNCTION reporting_summary(a uuid,r text,m text,d1 date,d2 date,b text,stock_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE sid uuid; result jsonb; start_at timestamptz; end_at timestamptz; stride interval;
BEGIN
 IF r IS NULL OR r NOT IN ('admin','seller') OR NOT is_active_role(a,r) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF r='seller' THEN
  SELECT id INTO sid FROM seller_profiles WHERE user_id=a AND status='approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Approved seller required' USING ERRCODE='42501'; END IF;
 END IF;
 IF m IS NULL OR m NOT IN ('test','live') OR d1 IS NULL OR d2 IS NULL OR d1<date '2000-01-01' OR d2>date '2100-12-31' OR d2<d1 OR d2-d1>1826 OR b IS NULL OR b NOT IN ('day','week','month','year') OR (b='day' AND d2-d1>365) OR stock_limit IS NULL OR stock_limit NOT BETWEEN 0 AND 1000 THEN RAISE EXCEPTION 'Invalid report filters' USING ERRCODE='22023'; END IF;
 start_at:=d1::timestamp AT TIME ZONE 'Africa/Blantyre'; end_at:=(d2+1)::timestamp AT TIME ZONE 'Africa/Blantyre';
 stride:=CASE b WHEN 'day' THEN interval '1 day' WHEN 'week' THEN interval '1 week' WHEN 'month' THEN interval '1 month' ELSE interval '1 year' END;
 WITH paid AS MATERIALIZED (
  SELECT p.id,p.order_id,p.amount,p.paid_at,o.buyer_id FROM payments p JOIN orders o ON o.id=p.order_id
  WHERE p.method_code='paychangu' AND p.provider_mode=m AND p.status='paid' AND p.paid_at>=start_at AND p.paid_at<end_at
   AND EXISTS(SELECT 1 FROM payment_events e WHERE e.payment_id=p.id AND e.event_type='paychangu_verified' AND e.event_key=p.provider_reference)
 ), paid_groups AS MATERIALIZED (
  SELECT so.id,so.order_id,so.seller_id,so.status,so.delivery_fee,p.paid_at,p.buyer_id
  FROM paid p JOIN seller_orders so ON so.order_id=p.order_id WHERE sid IS NULL OR so.seller_id=sid
 ), lines AS MATERIALIZED (
  SELECT g.id AS group_id,g.seller_id,i.product_id,i.quantity,i.line_total FROM paid_groups g JOIN order_items i ON i.seller_order_id=g.id WHERE g.status<>'cancelled'
 ), allocations AS MATERIALIZED (
  SELECT g.id,g.seller_id,g.order_id,g.paid_at,g.buyer_id,coalesce(sum(l.line_total),0)+g.delivery_fee AS amount
  FROM paid_groups g LEFT JOIN lines l ON l.group_id=g.id WHERE g.status<>'cancelled' GROUP BY g.id,g.seller_id,g.order_id,g.paid_at,g.buyer_id,g.delivery_fee
 ), figures AS (
  SELECT p.order_id,p.paid_at,p.buyer_id,p.amount::numeric AS amount FROM paid p WHERE r='admin'
  UNION ALL SELECT al.order_id,al.paid_at,al.buyer_id,al.amount FROM allocations al WHERE r='seller'
 ), buckets AS (
  SELECT generate_series(date_trunc(b,d1::timestamp),date_trunc(b,d2::timestamp),stride) AS bucket
 ), trend AS (
  SELECT date_trunc(b,f.paid_at AT TIME ZONE 'Africa/Blantyre') AS bucket,count(DISTINCT f.order_id) AS orders,sum(f.amount) AS amount FROM figures f GROUP BY 1
 ), scoped_products AS MATERIALIZED (SELECT p.id,p.name,p.status,p.category_id,p.seller_id FROM products p WHERE sid IS NULL OR p.seller_id=sid),
 low_stock AS MATERIALIZED (SELECT k.id,k.sku_code,k.stock,p.id AS product_id,p.name FROM product_skus k JOIN scoped_products p ON p.id=k.product_id WHERE k.active AND p.status<>'archived' AND k.stock<=stock_limit),
 top_products AS (SELECT l.product_id,p.name,sum(l.quantity) AS units,sum(l.line_total) AS value FROM lines l JOIN products p ON p.id=l.product_id GROUP BY l.product_id,p.name ORDER BY sum(l.quantity) DESC,l.product_id LIMIT 10),
 top_categories AS (SELECT c.id,c.name,sum(l.quantity) AS units,sum(l.line_total) AS value FROM lines l JOIN products p ON p.id=l.product_id JOIN categories c ON c.id=p.category_id GROUP BY c.id,c.name ORDER BY sum(l.quantity) DESC,c.id LIMIT 10),
 top_sellers AS (SELECT s.id,s.business_name,count(*) AS groups,sum(al.amount) AS value FROM allocations al JOIN seller_profiles s ON s.id=al.seller_id WHERE r='admin' GROUP BY s.id,s.business_name ORDER BY sum(al.amount) DESC,s.id LIMIT 10)
 SELECT jsonb_build_object(
  'mode',m,'currency','MWK','timezone','Africa/Blantyre','from',d1,'to',d2,'bucket',b,
  'basis',CASE r WHEN 'admin' THEN 'verified_currently_paid_receipts' ELSE 'currently_paid_non_cancelled_group_allocation' END,
  'financial',jsonb_build_object('amount',coalesce((SELECT sum(amount) FROM figures),0)::numeric(38,2)::text,'orders',(SELECT count(DISTINCT order_id) FROM figures),'distinctBuyers',(SELECT count(DISTINCT buyer_id) FROM figures),'units',(SELECT coalesce(sum(quantity),0) FROM lines)),
  'salesTrend',(SELECT coalesce(jsonb_agg(jsonb_build_object('period',bk.bucket::date,'amount',coalesce(t.amount,0)::numeric(38,2)::text,'orders',coalesce(t.orders,0)) ORDER BY bk.bucket),'[]'::jsonb) FROM buckets bk LEFT JOIN trend t ON t.bucket=bk.bucket),
  'paidOrderGroupsByStatus',(SELECT coalesce(jsonb_object_agg(st,n),'{}'::jsonb) FROM (SELECT status::text st,count(*) n FROM paid_groups GROUP BY status) x),
  'topProducts',(SELECT coalesce(jsonb_agg(jsonb_build_object('productId',product_id,'name',name,'units',units,'itemValue',value::numeric(38,2)::text) ORDER BY units DESC,product_id),'[]'::jsonb) FROM top_products),
  'topCategories',(SELECT coalesce(jsonb_agg(jsonb_build_object('categoryId',id,'name',name,'units',units,'itemValue',value::numeric(38,2)::text) ORDER BY units DESC,id),'[]'::jsonb) FROM top_categories),
  'topSellers',CASE WHEN r='admin' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('sellerId',id,'name',business_name,'groups',groups,'allocatedValue',value::numeric(38,2)::text) ORDER BY value DESC,id),'[]'::jsonb) FROM top_sellers) ELSE NULL END,
  'current',jsonb_build_object(
   'productsByStatus',(SELECT coalesce(jsonb_object_agg(st,n),'{}'::jsonb) FROM (SELECT status::text st,count(*) n FROM scoped_products GROUP BY status) x),
   'lowStockThreshold',stock_limit,'lowStockCount',(SELECT count(*) FROM low_stock),
   'lowStockItems',(SELECT coalesce(jsonb_agg(jsonb_build_object('skuId',id,'skuCode',sku_code,'productId',product_id,'name',name,'stock',stock) ORDER BY stock,id),'[]'::jsonb) FROM (SELECT * FROM low_stock ORDER BY stock,id LIMIT 50) x),
   'supportByStatus',(SELECT coalesce(jsonb_object_agg(st,n),'{}'::jsonb) FROM (SELECT c.status st,count(*) n FROM support_cases c WHERE c.payment_mode=m AND (r='admin' OR support_visible(a,m,c)) GROUP BY c.status) x),
   'accountsByRole',CASE WHEN r='admin' THEN (SELECT coalesce(jsonb_object_agg(rc,n),'{}'::jsonb) FROM (SELECT role_code rc,count(*) n FROM user_roles GROUP BY role_code) x) ELSE NULL END,
   'activeAccountsByRole',CASE WHEN r='admin' THEN (SELECT coalesce(jsonb_object_agg(rc,n),'{}'::jsonb) FROM (SELECT ur.role_code rc,count(*) n FROM user_roles ur JOIN users u ON u.id=ur.user_id WHERE u.status='active' GROUP BY ur.role_code) x) ELSE NULL END,
   'sellersByStatus',CASE WHEN r='admin' THEN (SELECT coalesce(jsonb_object_agg(st,n),'{}'::jsonb) FROM (SELECT status::text st,count(*) n FROM seller_profiles GROUP BY status) x) ELSE NULL END,
   'categoryCount',CASE WHEN r='admin' THEN (SELECT count(*) FROM categories WHERE active) ELSE (SELECT count(DISTINCT category_id) FROM scoped_products) END
  )
 ) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION reporting_summary(uuid,text,text,date,date,text,integer) FROM PUBLIC,marketplace_api;
GRANT EXECUTE ON FUNCTION reporting_summary(uuid,text,text,date,date,text,integer) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(14,'Read-only role-scoped marketplace reporting');
COMMIT;
