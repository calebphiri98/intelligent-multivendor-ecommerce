-- Run only on a fresh development/test branch after 001_marketplace.sql.
-- All fixtures are fictional and rolled back. A failed assertion raises an error.
BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$
DECLARE
 b uuid; b2 uuid; a uuid; s1u uuid; s2u uuid; s1 uuid; s2 uuid; c uuid;
 p1 uuid; p2 uuid; k1 uuid; k2 uuid; addr uuid; o uuid; g1 uuid; g2 uuid; pay uuid;
 req uuid:=gen_random_uuid(); run uuid; rejected boolean; i uuid;
BEGIN
 INSERT INTO users(email,password_hash,full_name) VALUES('buyer-'||req||'@example.invalid',repeat('x',60),'Test buyer') RETURNING id INTO b;
 INSERT INTO users(email,password_hash,full_name) VALUES('buyer2-'||req||'@example.invalid',repeat('x',60),'Other buyer') RETURNING id INTO b2;
 INSERT INTO users(email,password_hash,full_name) VALUES('admin-'||req||'@example.invalid',repeat('x',60),'Test admin') RETURNING id INTO a;
 INSERT INTO users(email,password_hash,full_name) VALUES('seller1-'||req||'@example.invalid',repeat('x',60),'Seller one') RETURNING id INTO s1u;
 INSERT INTO users(email,password_hash,full_name) VALUES('seller2-'||req||'@example.invalid',repeat('x',60),'Seller two') RETURNING id INTO s2u;
 INSERT INTO user_roles(user_id,role_code) VALUES(b,'buyer'),(b2,'buyer'),(a,'admin'),(s1u,'seller'),(s2u,'seller');
 INSERT INTO buyer_profiles(user_id) VALUES(b),(b2);
 INSERT INTO seller_profiles(user_id,business_name,slug,district,status,reviewed_by,reviewed_at) VALUES(s1u,'Shop One','one-'||req,'Blantyre','approved',a,now()) RETURNING id INTO s1;
 INSERT INTO seller_profiles(user_id,business_name,slug,district,status,reviewed_by,reviewed_at) VALUES(s2u,'Shop Two','two-'||req,'Lilongwe','approved',a,now()) RETURNING id INTO s2;
 INSERT INTO categories(name,slug) VALUES('Test category','test-'||req) RETURNING id INTO c;
 INSERT INTO products(seller_id,category_id,name,slug,status,reviewed_by,reviewed_at) VALUES(s1,c,'Test laptop','laptop','published',a,now()) RETURNING id INTO p1;
 INSERT INTO products(seller_id,category_id,name,slug,status,reviewed_by,reviewed_at) VALUES(s2,c,'Test shoes','shoes','published',a,now()) RETURNING id INTO p2;
 INSERT INTO product_skus(product_id,sku_code,price,stock) VALUES(p1,'LAPTOP',1000,5) RETURNING id INTO k1;
 INSERT INTO product_skus(product_id,sku_code,price,stock) VALUES(p2,'SHOES',200,10) RETURNING id INTO k2;
 INSERT INTO addresses(buyer_id,recipient,phone,district,city_or_area,address_line) VALUES(b,'Test buyer','000000000','Blantyre','Test area','Test address') RETURNING id INTO addr;
 INSERT INTO carts(buyer_id) VALUES(b);
 INSERT INTO cart_items(buyer_id,sku_id,quantity) VALUES(b,k1,2),(b,k2,3);
 -- Consent and role constraints.
 rejected:=false; BEGIN INSERT INTO user_interactions(buyer_id,event_type,product_id) VALUES(b,'view',p1); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: opt-out event accepted'; END IF;
 rejected:=false; BEGIN INSERT INTO buyer_profiles(user_id) VALUES(s1u); EXCEPTION WHEN foreign_key_violation THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: invalid buyer role'; END IF;
 rejected:=false; BEGIN UPDATE product_skus SET stock=-1 WHERE id=k1; EXCEPTION WHEN check_violation THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: negative stock'; END IF;
 -- Insufficient stock: no partial checkout or stock deduction.
 UPDATE cart_items SET quantity=99 WHERE buyer_id=b AND sku_id=k2;
 rejected:=false; BEGIN PERFORM checkout(b,gen_random_uuid(),addr); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected OR EXISTS(SELECT 1 FROM orders WHERE buyer_id=b) OR (SELECT stock FROM product_skus WHERE id=k1)<>5 THEN RAISE EXCEPTION 'FAIL: atomic rollback'; END IF;
 UPDATE cart_items SET quantity=3 WHERE buyer_id=b AND sku_id=k2;
 o:=checkout(b,req,addr);
 IF checkout(b,req,addr)<>o THEN RAISE EXCEPTION 'FAIL: checkout retry'; END IF;
 IF (SELECT count(*) FROM seller_orders WHERE order_id=o)<>2 OR (SELECT original_total FROM v_order_totals WHERE id=o)<>2600 OR (SELECT stock FROM product_skus WHERE id=k1)<>3 OR (SELECT stock FROM product_skus WHERE id=k2)<>7 THEN RAISE EXCEPTION 'FAIL: multi-seller checkout'; END IF;
 SELECT id INTO g1 FROM seller_orders WHERE order_id=o AND seller_id=s1;
 SELECT id INTO g2 FROM seller_orders WHERE order_id=o AND seller_id=s2;
 -- Same SKU and product, wrong seller group: composite FK must reject.
 rejected:=false; BEGIN INSERT INTO order_items(seller_order_id,seller_id,product_id,sku_id,product_name,sku_label,sku_options,quantity,unit_price) VALUES(g1,s2,p2,k2,'Wrong shop','Default','{}',1,200); EXCEPTION WHEN foreign_key_violation THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: cross-seller relationship'; END IF;
 rejected:=false; BEGIN PERFORM cancel_seller_order(s2u,g1,'wrong owner'); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: cross-seller action'; END IF;
 PERFORM cancel_seller_order(b,g2,'test cancellation');
 PERFORM cancel_seller_order(b,g2,'retry');
 IF (SELECT stock FROM product_skus WHERE id=k2)<>10 OR (SELECT active_total FROM v_order_totals WHERE id=o)<>2000 OR (SELECT original_total FROM v_order_totals WHERE id=o)<>2600 THEN RAISE EXCEPTION 'FAIL: cancellation or history'; END IF;
 SELECT id INTO pay FROM payments WHERE order_id=o AND status='pending';
 IF (SELECT amount FROM payments WHERE id=pay)<>2000 THEN RAISE EXCEPTION 'FAIL: payment recalculation'; END IF;
 PERFORM confirm_demo_payment(b,pay,'test-event'); PERFORM confirm_demo_payment(b,pay,'test-event');
 IF (SELECT count(*) FROM payment_events WHERE payment_id=pay)<>1 THEN RAISE EXCEPTION 'FAIL: payment retry'; END IF;
 rejected:=false; BEGIN PERFORM cancel_seller_order(b,g1,'paid'); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: paid cancellation allowed'; END IF;
 rejected:=false; BEGIN PERFORM advance_seller_order(s2u,g1,'confirmed'); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: foreign seller update'; END IF;
 rejected:=false; BEGIN PERFORM advance_seller_order(s1u,g1,'delivered'); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: invalid state transition'; END IF;
 SELECT id INTO i FROM order_items WHERE seller_order_id=g1;
 rejected:=false; BEGIN INSERT INTO product_reviews(order_item_id,rating) VALUES(i,5); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: review before delivery'; END IF;
 PERFORM advance_seller_order(s1u,g1,'confirmed'); PERFORM advance_seller_order(s1u,g1,'processing'); PERFORM advance_seller_order(s1u,g1,'dispatched'); PERFORM advance_seller_order(s1u,g1,'delivered');
 INSERT INTO product_reviews(order_item_id,rating,status) VALUES(i,5,'published');
 UPDATE product_skus SET price=1200 WHERE id=k1;
 IF (SELECT unit_price FROM order_items WHERE id=i)<>1000 THEN RAISE EXCEPTION 'FAIL: price snapshot'; END IF;
 -- Recommendation eligibility, ownership and privacy.
 UPDATE privacy_preferences SET personalization_enabled=true WHERE buyer_id IN (b,b2);
 INSERT INTO user_interactions(buyer_id,event_type,product_id) VALUES(b,'view',p1);
 INSERT INTO recommendation_runs(buyer_id,algorithm,model_version) VALUES(b,'test','fixture') RETURNING id INTO run;
 INSERT INTO recommendation_items(run_id,product_id,rank,score) VALUES(run,p1,1,0.9);
 INSERT INTO user_interactions(buyer_id,event_type,product_id,run_id) VALUES(b,'recommendation_click',p1,run);
 rejected:=false; BEGIN INSERT INTO user_interactions(buyer_id,event_type,product_id,run_id) VALUES(b2,'recommendation_click',p1,run); EXCEPTION WHEN foreign_key_violation THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'FAIL: recommendation ownership'; END IF;
 UPDATE product_skus SET stock=0 WHERE id=k1;
 IF EXISTS(SELECT 1 FROM v_current_recommendations WHERE run_id=run) THEN RAISE EXCEPTION 'FAIL: unavailable item recommended'; END IF;
 UPDATE privacy_preferences SET personalization_enabled=false WHERE buyer_id=b;
 IF EXISTS(SELECT 1 FROM user_interactions WHERE buyer_id=b) OR EXISTS(SELECT 1 FROM recommendation_runs WHERE buyer_id=b) THEN RAISE EXCEPTION 'FAIL: opt-out purge'; END IF;
 RAISE NOTICE 'PASS: all database smoke-test assertions completed';
END; $$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT 'PASS: integrity checks completed; fixtures will be rolled back' AS result;
ROLLBACK;
