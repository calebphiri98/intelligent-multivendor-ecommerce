BEGIN;
SET LOCAL search_path=marketplace,pg_catalog;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=12) THEN RAISE EXCEPTION 'Migration 12 required'; END IF; END $$;
ALTER TABLE support_cases ADD COLUMN payment_mode text CHECK(payment_mode IN ('test','live')),
 ADD COLUMN category text NOT NULL DEFAULT 'general' CHECK(category IN ('general','product','seller','payment','delivery','order')),
 ADD COLUMN priority text NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent'));
-- Existing unclassified cases remain intact and inaccessible through mode-scoped APIs.
CREATE TABLE support_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 case_id uuid NOT NULL REFERENCES support_cases(id), author_id uuid NOT NULL REFERENCES users(id),
 author_role text NOT NULL CHECK(author_role IN ('buyer','seller','admin')),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_case_idx ON support_messages(case_id,id);
CREATE INDEX support_cases_owner_idx ON support_cases(opened_by,payment_mode,updated_at DESC,id DESC);
CREATE INDEX support_cases_group_idx ON support_cases(seller_order_id,payment_mode);
CREATE INDEX support_cases_queue_idx ON support_cases(payment_mode,status,updated_at DESC,id DESC);
CREATE FUNCTION support_actor(a uuid,m text) RETURNS void LANGUAGE plpgsql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
BEGIN
 IF m IS NULL OR m NOT IN ('test','live') THEN RAISE EXCEPTION 'Invalid mode' USING ERRCODE='22023'; END IF;
 IF NOT (is_active_role(a,'buyer') OR is_active_role(a,'seller') OR is_active_role(a,'admin')) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION support_visible(a uuid,m text,c support_cases) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT (c).payment_mode=m AND (is_active_role(a,'admin') OR ((c).opened_by=a AND (is_active_role(a,'buyer') OR is_active_role(a,'seller'))) OR (is_active_role(a,'seller') AND EXISTS(SELECT 1 FROM seller_orders so JOIN seller_profiles s ON s.id=so.seller_id WHERE so.id=(c).seller_order_id AND s.user_id=a)))
$$;
CREATE FUNCTION support_json(c support_cases) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,marketplace,pg_temp AS $$
 SELECT jsonb_build_object('id',(c).id,'category',(c).category,'priority',(c).priority,'subject',(c).subject,'description',(c).description,'status',(c).status,'productId',(c).product_id,'sellerId',(c).seller_id,'sellerOrderId',(c).seller_order_id,'resolution',(c).resolution,'assigned',(c).assigned_to IS NOT NULL,'createdAt',(c).created_at,'updatedAt',(c).updated_at)
$$;
-- Generic messages only: do not leak case contents into notification previews.
CREATE FUNCTION support_notify(c support_cases,a uuid,k text,t text,b text) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE recipient uuid; r record;
BEGIN
 IF c.opened_by<>a THEN PERFORM notify_user(c.opened_by,k,t,b,'support_case',c.id,c.payment_mode); END IF;
 SELECT s.user_id INTO recipient FROM seller_orders so JOIN seller_profiles s ON s.id=so.seller_id WHERE so.id=c.seller_order_id;
 IF recipient IS NOT NULL AND recipient<>a AND recipient<>c.opened_by THEN PERFORM notify_user(recipient,k,t,b,'support_case',c.id,c.payment_mode); END IF;
 FOR r IN SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id AND ur.role_code='admin' WHERE u.status='active' AND u.id<>a AND u.id<>c.opened_by AND u.id IS DISTINCT FROM recipient AND (c.assigned_to IS NULL OR u.id=c.assigned_to) LOOP
  PERFORM notify_user(r.id,k,t,b,'support_case',c.id,c.payment_mode);
 END LOOP;
END $$;
CREATE FUNCTION support_open(a uuid,m text,cat text,sub text,descr text,pid uuid,sid uuid,gid uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE c support_cases;
BEGIN
 PERFORM support_actor(a,m);
 IF NOT (is_active_role(a,'buyer') OR is_active_role(a,'seller')) THEN RAISE EXCEPTION 'Buyer or seller required' USING ERRCODE='42501'; END IF;
 IF cat IS NULL OR cat NOT IN ('general','product','seller','payment','delivery','order') OR sub IS NULL OR length(btrim(sub)) NOT BETWEEN 1 AND 160 OR descr IS NULL OR length(btrim(descr)) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid support input' USING ERRCODE='22023'; END IF;
 IF NOT ((cat='general' AND num_nonnulls(pid,sid,gid)=0) OR (cat='product' AND pid IS NOT NULL AND num_nonnulls(pid,sid,gid)=1) OR (cat='seller' AND sid IS NOT NULL AND num_nonnulls(pid,sid,gid)=1) OR (cat IN ('payment','delivery','order') AND gid IS NOT NULL AND num_nonnulls(pid,sid,gid)=1)) THEN RAISE EXCEPTION 'Invalid case reference' USING ERRCODE='22023'; END IF;
 IF cat<>'general' AND NOT is_active_role(a,'buyer') THEN RAISE EXCEPTION 'Buyer required for linked complaint' USING ERRCODE='42501'; END IF;
 IF pid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public_catalogue_products WHERE id=pid) THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
 IF sid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seller_profiles s WHERE s.id=sid AND s.status='approved' AND is_active_role(s.user_id,'seller')) THEN RAISE EXCEPTION 'Seller not found' USING ERRCODE='P0002'; END IF;
 IF gid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seller_orders so JOIN orders o ON o.id=so.order_id JOIN payments p ON p.order_id=o.id WHERE so.id=gid AND o.buyer_id=a AND p.method_code='paychangu' AND p.provider_mode=m) THEN RAISE EXCEPTION 'Order not found in this payment mode' USING ERRCODE='P0002'; END IF;
 INSERT INTO support_cases(opened_by,product_id,seller_id,seller_order_id,subject,description,payment_mode,category) VALUES(a,pid,sid,gid,btrim(sub),btrim(descr),m,cat) RETURNING * INTO c;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(a,'support_open','support_case',c.id::text,jsonb_build_object('category',cat,'mode',m));
 PERFORM support_notify(c,a,'support_open','New support case','A support case requires attention.');
 RETURN support_json(c);
END $$;
CREATE FUNCTION support_read(a uuid,m text,cid uuid,st text,lim integer,offst integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE c support_cases; result jsonb;
BEGIN
 PERFORM support_actor(a,m);
 IF lim IS NULL OR lim NOT BETWEEN 1 AND 51 OR offst IS NULL OR offst NOT BETWEEN 0 AND 10000 OR (st IS NOT NULL AND st NOT IN ('open','reviewing','resolved','closed')) THEN RAISE EXCEPTION 'Invalid query' USING ERRCODE='22023'; END IF;
 IF cid IS NOT NULL THEN
  SELECT * INTO c FROM support_cases x WHERE x.id=cid AND support_visible(a,m,x);
  IF NOT FOUND THEN RAISE EXCEPTION 'Case not found' USING ERRCODE='P0002'; END IF;
  RETURN support_json(c);
 END IF;
 SELECT coalesce(jsonb_agg(support_json(x.case_row) ORDER BY x.updated_at DESC,x.id DESC),'[]'::jsonb) INTO result FROM (SELECT c0 AS case_row,c0.updated_at,c0.id FROM support_cases c0 WHERE support_visible(a,m,c0) AND (st IS NULL OR c0.status=st) ORDER BY c0.updated_at DESC,c0.id DESC LIMIT lim OFFSET offst) x;
 RETURN result;
END $$;
CREATE FUNCTION support_messages_read(a uuid,m text,cid uuid,lim integer,offst integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 PERFORM support_actor(a,m);
 IF cid IS NULL OR lim IS NULL OR lim NOT BETWEEN 1 AND 51 OR offst IS NULL OR offst NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid query' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM support_cases c WHERE c.id=cid AND support_visible(a,m,c);
 IF NOT FOUND THEN RAISE EXCEPTION 'Case not found' USING ERRCODE='P0002'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id::text,'authorRole',x.author_role,'mine',x.author_id=a,'body',x.body,'createdAt',x.created_at) ORDER BY x.id),'[]'::jsonb) INTO result FROM (SELECT * FROM support_messages WHERE case_id=cid ORDER BY id LIMIT lim OFFSET offst) x;
 RETURN result;
END $$;
CREATE FUNCTION support_reply(a uuid,m text,cid uuid,msg text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE c support_cases; r support_messages; who text;
BEGIN
 PERFORM support_actor(a,m);
 IF msg IS NULL OR length(btrim(msg)) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM support_cases x WHERE x.id=cid AND support_visible(a,m,x) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Case not found' USING ERRCODE='P0002'; END IF;
 IF c.status NOT IN ('open','reviewing') THEN RAISE EXCEPTION 'Case not accepting messages' USING ERRCODE='23514'; END IF;
 who:=CASE WHEN is_active_role(a,'admin') THEN 'admin' WHEN c.opened_by=a AND is_active_role(a,'buyer') THEN 'buyer' ELSE 'seller' END;
 INSERT INTO support_messages(case_id,author_id,author_role,body) VALUES(cid,a,who,btrim(msg)) RETURNING * INTO r;
 UPDATE support_cases SET updated_at=now() WHERE id=cid RETURNING * INTO c;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(a,'support_reply','support_case',cid::text,jsonb_build_object('messageId',r.id::text,'mode',m));
 PERFORM support_notify(c,a,'support_reply','Support case message','A new message is available in a support case.');
 RETURN jsonb_build_object('id',r.id::text,'authorRole',r.author_role,'mine',true,'body',r.body,'createdAt',r.created_at);
END $$;
CREATE FUNCTION support_update(a uuid,m text,cid uuid,expected text,st text,pri text,why text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,marketplace,pg_temp AS $$
DECLARE c support_cases; previous text; oldpriority text;
BEGIN
 PERFORM support_actor(a,m);
 IF NOT is_active_role(a,'admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF expected IS NULL OR expected NOT IN ('open','reviewing','resolved','closed') OR st IS NULL OR st NOT IN ('open','reviewing','resolved','closed') OR (pri IS NOT NULL AND pri NOT IN ('low','normal','high','urgent')) OR why IS NULL OR length(btrim(why)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Invalid status input' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM support_cases x WHERE x.id=cid AND support_visible(a,m,x) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Case not found' USING ERRCODE='P0002'; END IF;
 IF c.status<>expected OR NOT ((expected='open' AND st='reviewing') OR (expected='reviewing' AND st='resolved') OR (expected='resolved' AND st IN ('reviewing','closed')) OR (expected=st AND st IN ('open','reviewing') AND pri IS NOT NULL AND pri<>c.priority)) THEN RAISE EXCEPTION 'Invalid or stale case transition' USING ERRCODE='23514'; END IF;
 previous:=c.status; oldpriority:=c.priority;
 UPDATE support_cases SET status=st,priority=coalesce(pri,priority),assigned_to=a,resolution=CASE WHEN st='resolved' THEN btrim(why) WHEN st='reviewing' THEN NULL ELSE resolution END WHERE id=cid RETURNING * INTO c;
 INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details) VALUES(a,'support_update','support_case',cid::text,jsonb_build_object('from',previous,'to',st,'oldPriority',oldpriority,'priority',c.priority,'reason',btrim(why),'mode',m));
 PERFORM support_notify(c,a,'support_status','Support case updated','A support case has been updated.');
 RETURN support_json(c);
END $$;
REVOKE ALL ON TABLE support_cases,support_messages FROM PUBLIC,marketplace_api;
REVOKE ALL ON SEQUENCE support_messages_id_seq FROM PUBLIC,marketplace_api;
REVOKE ALL ON FUNCTION support_actor(uuid,text),support_visible(uuid,text,support_cases),support_json(support_cases),support_notify(support_cases,uuid,text,text,text),support_open(uuid,text,text,text,text,uuid,uuid,uuid),support_read(uuid,text,uuid,text,integer,integer),support_messages_read(uuid,text,uuid,integer,integer),support_reply(uuid,text,uuid,text),support_update(uuid,text,uuid,text,text,text,text) FROM PUBLIC,marketplace_api;
GRANT EXECUTE ON FUNCTION support_open(uuid,text,text,text,text,uuid,uuid,uuid),support_read(uuid,text,uuid,text,integer,integer),support_messages_read(uuid,text,uuid,integer,integer),support_reply(uuid,text,uuid,text),support_update(uuid,text,uuid,text,text,text,text) TO marketplace_api;
INSERT INTO schema_migrations(version,description) VALUES(13,'Scoped support cases, conversations and administrative resolution');
COMMIT;
