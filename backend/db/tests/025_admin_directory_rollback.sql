BEGIN;
SET LOCAL search_path=pg_catalog,marketplace,pg_temp;
DO $$
DECLARE a uuid; b uuid; b2 uuid; b3 uuid; c uuid; s uuid; k uuid; product uuid; oid uuid; gid uuid; amount_value numeric; v timestamptz; r jsonb; suffix text:=replace(gen_random_uuid()::text,'-','');
BEGIN
 INSERT INTO users(email,password_hash,full_name) VALUES('admin-'||suffix||'@example.invalid',repeat('x',64),'Fixture Admin') RETURNING id INTO a;
 INSERT INTO user_roles(user_id,role_code) VALUES(a,'admin');
 b:=register_marketplace_user('buyer-'||suffix||'@example.invalid',repeat('x',64),'Fixture Buyer',NULL,'buyer',NULL,NULL,NULL,NULL);
 b2:=register_marketplace_user('other-'||suffix||'@example.invalid',repeat('x',64),'Other Buyer',NULL,'buyer',NULL,NULL,NULL,NULL);
 SELECT updated_at INTO v FROM users WHERE id=b;
 r:=admin_user_directory(a,'buyer','',suffix,20,0);
 IF jsonb_array_length(r->'items')<>2 OR (r->'items'->0) ? 'password_hash' THEN RAISE EXCEPTION 'Directory leak or missing accounts'; END IF;
 BEGIN PERFORM admin_user_directory(b,'','',suffix,20,0); RAISE EXCEPTION 'Non administrator listed users'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM admin_account_decision(b,b2,'delete','fixture removal',v); RAISE EXCEPTION 'Non administrator deleted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF admin_account_decision(a,b,'suspend','fixture suspension',v)->>'outcome'<>'suspended' THEN RAISE EXCEPTION 'Suspension failed'; END IF;
 BEGIN PERFORM admin_account_decision(a,b,'delete','fixture removal',v); RAISE EXCEPTION 'Stale deletion'; EXCEPTION WHEN check_violation THEN NULL; END;
 SELECT updated_at INTO v FROM users WHERE id=b;
 r:=admin_account_decision(a,b,'delete','fixture removal',v);
 IF r->>'outcome'<>'deleted' OR EXISTS(SELECT FROM users WHERE id=b) OR EXISTS(SELECT FROM privacy_preferences WHERE buyer_id=b) THEN RAISE EXCEPTION 'Unused buyer removal failed: %',r; END IF;
 INSERT INTO support_cases(opened_by,subject,description,status) VALUES(b2,'Fixture','Fixture','open');
 SELECT updated_at INTO v FROM users WHERE id=b2;
 BEGIN PERFORM admin_account_decision(a,b2,'delete','fixture removal',v); RAISE EXCEPTION 'Open case deletion accepted'; EXCEPTION WHEN SQLSTATE 'P2501' THEN NULL; END;
 UPDATE support_cases SET status='closed' WHERE opened_by=b2;
 r:=admin_account_decision(a,b2,'delete','fixture removal',v);
 IF r->>'outcome'<>'anonymized' OR NOT EXISTS(SELECT FROM users WHERE id=b2 AND status='deactivated' AND full_name='Removed account') OR EXISTS(SELECT FROM auth_tokens WHERE user_id=b2) THEN RAISE EXCEPTION 'Retained history removal failed'; END IF;
 INSERT INTO categories(name,slug) VALUES('Fixture','test-'||suffix) RETURNING id INTO c;
 r:=admin_delete_category(a,c,'test-'||suffix,'fixture removal');
 IF r->>'deleted'<>'true' OR EXISTS(SELECT FROM categories WHERE id=c) THEN RAISE EXCEPTION 'Unused category removal failed'; END IF;
 INSERT INTO categories(name,slug) VALUES('Fixture parent','parent-'||suffix) RETURNING id INTO c;
 INSERT INTO categories(name,slug,parent_id) VALUES('Child','child-'||suffix,c);
 BEGIN PERFORM admin_delete_category(a,c,'parent-'||suffix,'fixture removal'); RAISE EXCEPTION 'Parent deletion allowed'; EXCEPTION WHEN SQLSTATE 'P2502' THEN NULL; END;
 -- If an isolated catalogue fixture exists, prove a paid unfinished order blocks deletion.
 SELECT p.id,p.seller_id,sk.id,sk.price INTO product,s,k,amount_value FROM products p JOIN product_skus sk ON sk.product_id=p.id LIMIT 1;
 IF product IS NOT NULL THEN
  b3:=register_marketplace_user('paid-'||suffix||'@example.invalid',repeat('x',64),'Paid fixture',NULL,'buyer',NULL,NULL,NULL,NULL);
  INSERT INTO orders(buyer_id,request_key) VALUES(b3,gen_random_uuid()) RETURNING id INTO oid;
  INSERT INTO seller_orders(order_id,seller_id,fulfillment_method,recipient,phone,district,city_or_area,address_line) VALUES(oid,s,'delivery','Fixture','000','Fixture','Fixture','Fixture') RETURNING id INTO gid;
  INSERT INTO order_items(seller_order_id,seller_id,product_id,sku_id,product_name,sku_label,sku_options,quantity,unit_price) SELECT gid,s,product,k,'Fixture',label,options,1,amount_value FROM product_skus WHERE id=k;
  INSERT INTO payments(order_id,method_code,amount,status,request_key,paid_at) VALUES(oid,'demo',amount_value,'paid',gen_random_uuid(),now());
  SELECT updated_at INTO v FROM users WHERE id=b3;
  BEGIN PERFORM admin_account_decision(a,b3,'delete','fixture paid order',v); RAISE EXCEPTION 'Paid order deletion accepted'; EXCEPTION WHEN SQLSTATE 'P2501' THEN NULL; END;
  IF NOT EXISTS(SELECT FROM users WHERE id=b3 AND status='active') OR NOT EXISTS(SELECT FROM payments WHERE order_id=oid AND status='paid') THEN RAISE EXCEPTION 'Paid order or account changed'; END IF;
 END IF;
 RAISE NOTICE 'PASS: directory, authorization, stale version, physical deletion, historical retention, category dependencies';
END $$;
ROLLBACK;
