-- Intelligent Multi-Vendor E-Commerce System | V001 | PostgreSQL 16+
-- Run once on a fresh Neon database/branch. No credentials or sample users.
-- The entire migration is transactional; a second execution fails safely.
BEGIN;
CREATE SCHEMA marketplace;
REVOKE ALL ON SCHEMA marketplace FROM PUBLIC;
SET LOCAL search_path = marketplace, pg_catalog;

CREATE TABLE schema_migrations (
 version integer PRIMARY KEY, description text NOT NULL,
 applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE DOMAIN money_mwk AS numeric(18,2) CHECK (VALUE >= 0 AND VALUE <> 'NaN'::numeric);
CREATE TYPE account_state AS ENUM ('active','suspended','deactivated');
CREATE TYPE seller_state AS ENUM ('pending','approved','rejected','suspended');
CREATE TYPE listing_state AS ENUM ('draft','pending','published','rejected','archived');
CREATE TYPE fulfillment_state AS ENUM ('pending','confirmed','processing','ready','dispatched','delivered','cancelled');
CREATE TYPE payment_state AS ENUM ('pending','paid','failed','cancelled','partially_refunded','refunded');
CREATE TYPE interaction_kind AS ENUM ('view','search','cart_add','cart_remove','purchase','wishlist_add','wishlist_remove','recommendation_impression','recommendation_click');

-- 01 Identity and access: roles are explicit; administrator grants are server-only.
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND position('@' in email)>1),
 password_hash text NOT NULL CHECK (length(password_hash)>=20),
 full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 150),
 phone text CHECK (length(phone)<=32), status account_state NOT NULL DEFAULT 'active',
 email_verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(email)
);
CREATE TABLE roles (code text PRIMARY KEY CHECK (code IN ('buyer','seller','admin')));
INSERT INTO roles VALUES ('buyer'),('seller'),('admin');
CREATE TABLE user_roles (
 user_id uuid REFERENCES users(id) ON DELETE RESTRICT, role_code text REFERENCES roles(code),
 granted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,role_code)
);
CREATE TABLE buyer_profiles (
 user_id uuid PRIMARY KEY, role_code text GENERATED ALWAYS AS ('buyer'::text) STORED,
 FOREIGN KEY(user_id,role_code) REFERENCES user_roles(user_id,role_code)
);
CREATE TABLE seller_profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE,
 role_code text GENERATED ALWAYS AS ('seller'::text) STORED,
 business_name text NOT NULL CHECK (length(btrim(business_name)) BETWEEN 1 AND 160),
 slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 description text NOT NULL DEFAULT '', contact_phone text, contact_email text, district text NOT NULL,
 location_details text, logo_object_key text, banner_object_key text,
 status seller_state NOT NULL DEFAULT 'pending', reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz, review_note text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(user_id,role_code) REFERENCES user_roles(user_id,role_code),
 CHECK (status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE TABLE auth_tokens (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 purpose text NOT NULL CHECK (purpose IN ('refresh','password_reset','email_verification')),
 token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 consumed_at timestamptz, revoked_at timestamptz, CHECK (expires_at>created_at)
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens(user_id,purpose,expires_at);
CREATE TABLE addresses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_id uuid NOT NULL REFERENCES buyer_profiles(user_id),
 recipient text NOT NULL, phone text NOT NULL, district text NOT NULL, city_or_area text NOT NULL,
 address_line text NOT NULL, landmark text, is_default boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,buyer_id)
);
CREATE UNIQUE INDEX addresses_one_default ON addresses(buyer_id) WHERE is_default;

-- 02 Catalogue: one listing owner, one primary category, one or more sellable SKUs.
-- A simple product gets a default SKU. SKU is the only source of price and stock.
CREATE TABLE categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), parent_id uuid REFERENCES categories(id),
 name text NOT NULL CHECK (length(btrim(name))>0), slug text NOT NULL UNIQUE,
 active boolean NOT NULL DEFAULT true, CHECK (id IS DISTINCT FROM parent_id)
);
CREATE INDEX categories_parent_idx ON categories(parent_id);
CREATE TABLE products (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id uuid NOT NULL REFERENCES seller_profiles(id),
 category_id uuid NOT NULL REFERENCES categories(id), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 240),
 slug text NOT NULL, description text NOT NULL DEFAULT '', brand text,
 attributes jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(attributes)='object'),
 status listing_state NOT NULL DEFAULT 'draft', reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz, moderation_note text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 search_document tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,coalesce(name,'')||' '||coalesce(brand,'')||' '||coalesce(description,''))) STORED,
 UNIQUE(seller_id,slug), UNIQUE(id,seller_id),
 CHECK (status NOT IN ('published','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX products_category_idx ON products(category_id,status,created_at DESC);
CREATE INDEX products_seller_idx ON products(seller_id,status);
CREATE INDEX products_search_idx ON products USING gin(search_document);
CREATE INDEX products_attributes_idx ON products USING gin(attributes);
CREATE TABLE product_images (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 object_key text NOT NULL UNIQUE, alt_text text NOT NULL DEFAULT '', position integer NOT NULL DEFAULT 0 CHECK(position>=0),
 UNIQUE(product_id,position)
);
CREATE TABLE product_skus (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES products(id),
 sku_code text NOT NULL, label text NOT NULL DEFAULT 'Default',
 options jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(options)='object'),
 price money_mwk NOT NULL CHECK(price>0), sale_price money_mwk CHECK(sale_price>0 AND sale_price<price),
 stock integer NOT NULL DEFAULT 0 CHECK(stock>=0), active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(product_id,sku_code), UNIQUE(product_id,options), UNIQUE(id,product_id)
);
CREATE INDEX skus_product_active_idx ON product_skus(product_id,active);
CREATE TABLE inventory_movements (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sku_id uuid NOT NULL REFERENCES product_skus(id),
 before_qty integer NOT NULL CHECK(before_qty>=0), after_qty integer NOT NULL CHECK(after_qty>=0),
 reason text NOT NULL, actor_id uuid REFERENCES users(id), occurred_at timestamptz NOT NULL DEFAULT now(), CHECK(before_qty<>after_qty)
);
CREATE INDEX inventory_sku_time_idx ON inventory_movements(sku_id,occurred_at DESC);
CREATE TABLE carts (
 buyer_id uuid PRIMARY KEY REFERENCES buyer_profiles(user_id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cart_items (
 buyer_id uuid REFERENCES carts(buyer_id) ON DELETE CASCADE, sku_id uuid REFERENCES product_skus(id),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000), added_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(buyer_id,sku_id)
);
CREATE INDEX cart_items_sku_idx ON cart_items(sku_id);
CREATE TABLE wishlist_items (
 buyer_id uuid REFERENCES buyer_profiles(user_id), product_id uuid REFERENCES products(id),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(buyer_id,product_id)
);

-- 03 Commerce: customer order -> seller order -> order items.
-- Seller/product composite keys prevent assigning a line to an unrelated seller.
CREATE TABLE orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reference bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 buyer_id uuid NOT NULL REFERENCES buyer_profiles(user_id), request_key uuid NOT NULL,
 currency char(3) NOT NULL DEFAULT 'MWK' CHECK(currency='MWK'), placed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(buyer_id,request_key), UNIQUE(id,buyer_id)
);
CREATE INDEX orders_buyer_time_idx ON orders(buyer_id,placed_at DESC);
CREATE TABLE seller_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id),
 seller_id uuid NOT NULL REFERENCES seller_profiles(id), status fulfillment_state NOT NULL DEFAULT 'pending',
 fulfillment_method text NOT NULL CHECK(fulfillment_method IN ('delivery','collection')),
 -- Immutable snapshot of address/contact; not FK to a mutable saved address.
 recipient text NOT NULL, phone text NOT NULL, district text NOT NULL, city_or_area text NOT NULL,
 address_line text NOT NULL, landmark text,
 delivery_fee money_mwk NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(order_id,seller_id), UNIQUE(id,seller_id), UNIQUE(id,order_id)
);
CREATE INDEX seller_orders_seller_status_idx ON seller_orders(seller_id,status,updated_at DESC);
CREATE TABLE order_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_order_id uuid NOT NULL, seller_id uuid NOT NULL,
 product_id uuid NOT NULL, sku_id uuid NOT NULL,
 product_name text NOT NULL, sku_label text NOT NULL, sku_options jsonb NOT NULL CHECK(jsonb_typeof(sku_options)='object'),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000), unit_price money_mwk NOT NULL CHECK(unit_price>0),
 line_total numeric(22,2) GENERATED ALWAYS AS (quantity*unit_price) STORED,
 FOREIGN KEY(seller_order_id,seller_id) REFERENCES seller_orders(id,seller_id),
 FOREIGN KEY(product_id,seller_id) REFERENCES products(id,seller_id),
 FOREIGN KEY(sku_id,product_id) REFERENCES product_skus(id,product_id), UNIQUE(seller_order_id,sku_id)
);
CREATE INDEX order_items_product_idx ON order_items(product_id);
CREATE INDEX order_items_sku_idx ON order_items(sku_id);
CREATE TABLE order_status_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, seller_order_id uuid NOT NULL REFERENCES seller_orders(id),
 from_status fulfillment_state, to_status fulfillment_state NOT NULL, changed_by uuid REFERENCES users(id),
 reason text, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_history_idx ON order_status_history(seller_order_id,changed_at,id);
CREATE TABLE payment_methods (
 code text PRIMARY KEY, label text NOT NULL, enabled boolean NOT NULL DEFAULT false,
 is_demo boolean NOT NULL DEFAULT false
);
INSERT INTO payment_methods VALUES ('demo','Demonstration payment',true,true),('cod','Cash on delivery',false,false),('mobile_money','Mobile money',false,false),('bank','Bank transfer',false,false);
CREATE TABLE payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id),
 method_code text NOT NULL REFERENCES payment_methods(code), amount money_mwk NOT NULL CHECK(amount>0),
 status payment_state NOT NULL DEFAULT 'pending', request_key uuid NOT NULL, provider_reference text,
 created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz,
 UNIQUE(order_id,request_key), UNIQUE(method_code,provider_reference),
 CHECK(status NOT IN ('paid','partially_refunded','refunded') OR paid_at IS NOT NULL)
);
CREATE UNIQUE INDEX payments_one_open ON payments(order_id) WHERE status IN ('pending','paid','partially_refunded','refunded');
CREATE TABLE payment_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, payment_id uuid NOT NULL REFERENCES payments(id),
 event_key text NOT NULL, event_type text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), UNIQUE(payment_id,event_key)
);
CREATE TABLE refunds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), payment_id uuid NOT NULL REFERENCES payments(id),
 seller_order_id uuid REFERENCES seller_orders(id), amount money_mwk NOT NULL CHECK(amount>0),
 reason text NOT NULL, status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','approved','rejected','processed','failed')),
 created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz, provider_reference text UNIQUE
);
CREATE INDEX refunds_payment_idx ON refunds(payment_id);
CREATE TABLE shipments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_order_id uuid NOT NULL UNIQUE REFERENCES seller_orders(id),
 carrier text, tracking_reference text, dispatched_at timestamptz, delivered_at timestamptz,
 CHECK(delivered_at IS NULL OR (dispatched_at IS NOT NULL AND delivered_at>=dispatched_at))
);

-- 04 Trust, oversight and optional customer-facing features.
CREATE TABLE product_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id),
 rating smallint NOT NULL CHECK(rating BETWEEN 1 AND 5), body text CHECK(length(body)<=4000),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','hidden')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE support_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), opened_by uuid NOT NULL REFERENCES users(id),
 product_id uuid REFERENCES products(id), seller_id uuid REFERENCES seller_profiles(id), seller_order_id uuid REFERENCES seller_orders(id),
 subject text NOT NULL, description text NOT NULL, status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewing','resolved','closed')),
 assigned_to uuid REFERENCES users(id), resolution text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(num_nonnulls(product_id,seller_id,seller_order_id)<=1)
);
CREATE TABLE notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL,
 title text NOT NULL, body text NOT NULL, read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_unread_idx ON notifications(user_id,created_at DESC) WHERE read_at IS NULL;
CREATE TABLE audit_logs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid REFERENCES users(id), action text NOT NULL,
 entity_type text NOT NULL, entity_id text NOT NULL, details jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(details)='object'),
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_actor_time_idx ON audit_logs(actor_id,occurred_at DESC);
CREATE TABLE system_settings (
 key text PRIMARY KEY, value jsonb NOT NULL, updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
);

-- 05 Recommendation data foundation (no AI model yet).
-- Opt-in by default is FALSE. Separate optional events from required order records.
CREATE TABLE privacy_preferences (
 buyer_id uuid PRIMARY KEY REFERENCES buyer_profiles(user_id), personalization_enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE recommendation_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_id uuid NOT NULL REFERENCES buyer_profiles(user_id),
 algorithm text NOT NULL, model_version text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,buyer_id)
);
CREATE INDEX recommendation_runs_buyer_idx ON recommendation_runs(buyer_id,created_at DESC);
CREATE TABLE recommendation_items (
 run_id uuid REFERENCES recommendation_runs(id) ON DELETE CASCADE, product_id uuid REFERENCES products(id),
 rank integer NOT NULL CHECK(rank>0), score numeric(12,6) NOT NULL CHECK(score <> 'NaN'::numeric),
 PRIMARY KEY(run_id,product_id), UNIQUE(run_id,rank)
);
CREATE TABLE user_interactions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_id uuid NOT NULL REFERENCES buyer_profiles(user_id),
 event_type interaction_kind NOT NULL, product_id uuid REFERENCES products(id), category_id uuid REFERENCES categories(id),
 search_query text CHECK(length(search_query)<=250), run_id uuid,
 occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(run_id,buyer_id) REFERENCES recommendation_runs(id,buyer_id) ON DELETE CASCADE,
 FOREIGN KEY(run_id,product_id) REFERENCES recommendation_items(run_id,product_id) ON DELETE CASCADE,
 CHECK((event_type='search' AND (search_query IS NOT NULL OR category_id IS NOT NULL)) OR (event_type<>'search' AND product_id IS NOT NULL AND search_query IS NULL)),
 CHECK((event_type IN ('recommendation_impression','recommendation_click')) = (run_id IS NOT NULL))
);
CREATE INDEX interactions_buyer_time_idx ON user_interactions(buyer_id,occurred_at DESC);
CREATE INDEX interactions_product_time_idx ON user_interactions(product_id,occurred_at DESC) WHERE product_id IS NOT NULL;
CREATE INDEX interactions_category_idx ON user_interactions(category_id) WHERE category_id IS NOT NULL;

-- 06 Integrity triggers and query views.
CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN NEW.updated_at:=now(); RETURN NEW; END; $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['users','seller_profiles','products','product_skus','carts','seller_orders','product_reviews','support_cases','privacy_preferences','system_settings'] LOOP
 EXECUTE format('CREATE TRIGGER touch_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_updated_at()',t);
 END LOOP;
END; $$;
CREATE FUNCTION category_no_cycle() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN
 IF NEW.parent_id IS NOT NULL AND EXISTS (
 WITH RECURSIVE ancestors(id,parent_id) AS (SELECT id,parent_id FROM categories WHERE id=NEW.parent_id UNION SELECT c.id,c.parent_id FROM categories c JOIN ancestors a ON c.id=a.parent_id)
 SELECT 1 FROM ancestors WHERE id=NEW.id) THEN RAISE EXCEPTION 'Category cycle'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER category_no_cycle BEFORE INSERT OR UPDATE OF parent_id ON categories FOR EACH ROW EXECUTE FUNCTION category_no_cycle();
CREATE FUNCTION stock_audit() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
DECLARE old_qty integer:=0;
BEGIN
 IF TG_OP='UPDATE' THEN old_qty:=OLD.stock; END IF;
 IF old_qty<>NEW.stock THEN
 INSERT INTO inventory_movements(sku_id,before_qty,after_qty,reason,actor_id)
 VALUES(NEW.id,old_qty,NEW.stock,coalesce(nullif(current_setting('marketplace.stock_reason',true),''),'stock adjustment'),nullif(current_setting('marketplace.actor_id',true),'')::uuid);
 END IF; RETURN NEW;
END; $$;
CREATE TRIGGER stock_audit AFTER INSERT OR UPDATE OF stock ON product_skus FOR EACH ROW EXECUTE FUNCTION stock_audit();
CREATE FUNCTION require_consent() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN
 PERFORM 1 FROM privacy_preferences WHERE buyer_id=NEW.buyer_id AND personalization_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Personalization is not enabled'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER interaction_consent BEFORE INSERT OR UPDATE ON user_interactions FOR EACH ROW EXECUTE FUNCTION require_consent();
CREATE TRIGGER run_consent BEFORE INSERT OR UPDATE ON recommendation_runs FOR EACH ROW EXECUTE FUNCTION require_consent();
CREATE FUNCTION purge_on_optout() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN IF NOT NEW.personalization_enabled THEN
 DELETE FROM user_interactions WHERE buyer_id=NEW.buyer_id;
 DELETE FROM recommendation_runs WHERE buyer_id=NEW.buyer_id;
 END IF; RETURN NEW; END; $$;
CREATE TRIGGER purge_on_optout AFTER UPDATE OF personalization_enabled ON privacy_preferences FOR EACH ROW EXECUTE FUNCTION purge_on_optout();
CREATE FUNCTION initialize_privacy() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN INSERT INTO privacy_preferences(buyer_id) VALUES(NEW.user_id); RETURN NEW; END; $$;
CREATE TRIGGER initialize_privacy AFTER INSERT ON buyer_profiles FOR EACH ROW EXECUTE FUNCTION initialize_privacy();

CREATE FUNCTION check_review_purchase() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM order_items i JOIN seller_orders s ON s.id=i.seller_order_id WHERE i.id=NEW.order_item_id AND s.status='delivered') THEN
 RAISE EXCEPTION 'Review requires delivered purchase'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER review_purchase BEFORE INSERT OR UPDATE OF order_item_id ON product_reviews FOR EACH ROW EXECUTE FUNCTION check_review_purchase();
CREATE FUNCTION prevent_history_change() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Historical record is immutable'; END; $$;
CREATE TRIGGER order_items_immutable BEFORE UPDATE OR DELETE ON order_items FOR EACH ROW EXECUTE FUNCTION prevent_history_change();
CREATE TRIGGER orders_immutable BEFORE UPDATE OR DELETE ON orders FOR EACH ROW EXECUTE FUNCTION prevent_history_change();
CREATE TRIGGER order_history_immutable BEFORE UPDATE OR DELETE ON order_status_history FOR EACH ROW EXECUTE FUNCTION prevent_history_change();
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION prevent_history_change();
CREATE TRIGGER stock_history_immutable BEFORE UPDATE OR DELETE ON inventory_movements FOR EACH ROW EXECUTE FUNCTION prevent_history_change();
CREATE TRIGGER privacy_no_delete BEFORE DELETE ON privacy_preferences FOR EACH ROW EXECUTE FUNCTION prevent_history_change();
CREATE FUNCTION product_owner_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN IF NEW.seller_id<>OLD.seller_id THEN RAISE EXCEPTION 'Product ownership cannot change'; END IF; RETURN NEW; END; $$;
CREATE TRIGGER product_owner_guard BEFORE UPDATE OF seller_id ON products FOR EACH ROW EXECUTE FUNCTION product_owner_guard();
CREATE FUNCTION seller_order_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Seller order cannot be deleted'; END IF;
 IF TG_OP='INSERT' THEN IF NEW.status<>'pending' THEN RAISE EXCEPTION 'New seller order must be pending'; END IF; RETURN NEW; END IF;
 IF (to_jsonb(NEW)-'status'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at') THEN RAISE EXCEPTION 'Seller order snapshot is immutable'; END IF;
 IF NEW.status<>OLD.status AND NOT (
 (OLD.status='pending' AND NEW.status IN ('confirmed','cancelled')) OR
 (OLD.status='confirmed' AND NEW.status IN ('processing','cancelled')) OR
 (OLD.status='processing' AND NEW.status IN ('ready','dispatched')) OR
 (OLD.status='ready' AND NEW.status IN ('dispatched','delivered')) OR
 (OLD.status='dispatched' AND NEW.status='delivered')) THEN RAISE EXCEPTION 'Invalid fulfillment transition'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER seller_order_guard BEFORE INSERT OR UPDATE OR DELETE ON seller_orders FOR EACH ROW EXECUTE FUNCTION seller_order_guard();
CREATE FUNCTION status_audit() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
DECLARE previous fulfillment_state;
BEGIN
 IF TG_OP='UPDATE' THEN previous:=OLD.status; IF previous=NEW.status THEN RETURN NEW; END IF; END IF;
 INSERT INTO order_status_history(seller_order_id,from_status,to_status,changed_by,reason)
 VALUES(NEW.id,previous,NEW.status,nullif(current_setting('marketplace.actor_id',true),'')::uuid,nullif(current_setting('marketplace.status_reason',true),'')); RETURN NEW;
END; $$;
CREATE TRIGGER status_audit AFTER INSERT OR UPDATE OF status ON seller_orders FOR EACH ROW EXECUTE FUNCTION status_audit();
CREATE VIEW v_catalogue AS
 SELECT p.id,p.seller_id,p.category_id,p.name,p.slug,p.description,p.brand,p.attributes,p.search_document,p.created_at,
 s.business_name, min(coalesce(k.sale_price,k.price)) AS min_price,
 coalesce(sum(k.stock),0) AS available_stock
 FROM products p JOIN seller_profiles s ON s.id=p.seller_id JOIN users u ON u.id=s.user_id JOIN categories c ON c.id=p.category_id
 JOIN product_skus k ON k.product_id=p.id AND k.active
 WHERE p.status='published' AND s.status='approved' AND u.status='active' AND c.active
 GROUP BY p.id,s.id;
CREATE VIEW v_recommendation_candidates AS SELECT * FROM v_catalogue WHERE available_stock>0;
CREATE VIEW v_seller_order_totals AS
 SELECT s.id,s.order_id,s.seller_id,s.status,coalesce(sum(i.line_total),0) AS subtotal,s.delivery_fee,
 coalesce(sum(i.line_total),0)+s.delivery_fee AS total
 FROM seller_orders s LEFT JOIN order_items i ON i.seller_order_id=s.id GROUP BY s.id;
CREATE VIEW v_order_totals AS
 SELECT o.id,o.reference,o.buyer_id,o.placed_at,o.currency,coalesce(sum(t.total),0) AS original_total,
 coalesce(sum(t.total) FILTER(WHERE t.status<>'cancelled'),0) AS active_total,
 CASE WHEN count(t.id)=0 THEN 'empty' WHEN bool_and(t.status='cancelled') THEN 'cancelled'
 WHEN bool_and(t.status IN ('cancelled','delivered')) THEN 'completed' ELSE 'in_progress' END AS status
 FROM orders o LEFT JOIN v_seller_order_totals t ON t.order_id=o.id GROUP BY o.id;
CREATE VIEW v_product_ratings AS
 SELECT i.product_id,count(*) AS review_count,round(avg(r.rating),2) AS average_rating
 FROM product_reviews r JOIN order_items i ON i.id=r.order_item_id WHERE r.status='published' GROUP BY i.product_id;
CREATE VIEW v_seller_sales AS
 SELECT seller_id,count(*) AS seller_order_count,count(*) FILTER(WHERE status='delivered') AS delivered_count,
 coalesce(sum(total) FILTER(WHERE status='delivered'),0) AS delivered_order_value
 FROM v_seller_order_totals GROUP BY seller_id;
CREATE VIEW v_popular_products AS
 SELECT c.id AS product_id,coalesce(sum(i.quantity) FILTER(WHERE s.status='delivered'),0) AS delivered_units
 FROM v_recommendation_candidates c LEFT JOIN order_items i ON i.product_id=c.id LEFT JOIN seller_orders s ON s.id=i.seller_order_id GROUP BY c.id;
CREATE VIEW v_current_recommendations AS
 SELECT r.buyer_id,r.id AS run_id,r.created_at,r.algorithm,r.model_version,i.product_id,i.rank,i.score
 FROM (SELECT DISTINCT ON (buyer_id) * FROM recommendation_runs ORDER BY buyer_id,created_at DESC,id DESC) r
 JOIN privacy_preferences p ON p.buyer_id=r.buyer_id AND p.personalization_enabled
 JOIN recommendation_items i ON i.run_id=r.id JOIN v_recommendation_candidates c ON c.id=i.product_id;

-- 07 Atomic operations. The backend must supply the authenticated actor ID,
-- never an ID accepted from an untrusted request body. These are invoker functions.
CREATE FUNCTION is_active_role(p_user uuid,p_role text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=marketplace,pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
 WHERE u.id=p_user AND u.status='active' AND r.role_code=p_role)
$$;
CREATE FUNCTION lock_cart() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
DECLARE b uuid;
BEGIN
 IF TG_OP='UPDATE' AND NEW.buyer_id<>OLD.buyer_id THEN RAISE EXCEPTION 'Cart ownership cannot change'; END IF;
 IF TG_OP='DELETE' THEN b:=OLD.buyer_id; ELSE b:=NEW.buyer_id; END IF;
 PERFORM 1 FROM carts WHERE buyer_id=b FOR UPDATE;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER cart_item_lock BEFORE INSERT OR UPDATE OR DELETE ON cart_items FOR EACH ROW EXECUTE FUNCTION lock_cart();

CREATE FUNCTION checkout(p_buyer uuid,p_request uuid,p_address uuid,p_method text DEFAULT 'demo',p_fulfillment text DEFAULT 'delivery')
RETURNS uuid LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
DECLARE v_order uuid; v_group uuid; a addresses%ROWTYPE; r record; v_total numeric; v_count integer:=0; v_expected integer;
BEGIN
 IF p_request IS NULL OR NOT is_active_role(p_buyer,'buyer') THEN RAISE EXCEPTION 'Invalid buyer or request key'; END IF;
 -- Serialize repeat checkouts and concurrent cart changes for this buyer.
 PERFORM 1 FROM users WHERE id=p_buyer AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Inactive buyer'; END IF;
 SELECT id INTO v_order FROM orders WHERE buyer_id=p_buyer AND request_key=p_request;
 IF FOUND THEN RETURN v_order; END IF;
 PERFORM 1 FROM carts WHERE buyer_id=p_buyer FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cart not found'; END IF;
 SELECT count(*) INTO v_expected FROM cart_items WHERE buyer_id=p_buyer;
 IF v_expected=0 THEN RAISE EXCEPTION 'Cart is empty'; END IF;
 IF p_fulfillment IS NULL OR p_fulfillment NOT IN ('delivery','collection') THEN RAISE EXCEPTION 'Invalid fulfillment method'; END IF;
 IF p_method IS NULL OR NOT EXISTS(SELECT 1 FROM payment_methods WHERE code=p_method AND enabled AND code IN ('demo','cod')) THEN RAISE EXCEPTION 'Payment method unavailable'; END IF;
 SELECT * INTO a FROM addresses WHERE id=p_address AND buyer_id=p_buyer FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Address does not belong to buyer'; END IF;
 INSERT INTO orders(buyer_id,request_key) VALUES(p_buyer,p_request) RETURNING id INTO v_order;
 PERFORM set_config('marketplace.actor_id',p_buyer::text,true);
 PERFORM set_config('marketplace.stock_reason','checkout:'||v_order::text,true);
 PERFORM set_config('marketplace.status_reason','checkout',true);
 -- Lock stock and eligibility records in a repeatable SKU order; revalidate before writing.
 FOR r IN SELECT k.id AS sku_id,k.product_id,k.label,k.options,k.stock,k.active AS sku_active,
 coalesce(k.sale_price,k.price) AS unit_price,ci.quantity,p.name,p.seller_id,p.status AS product_status,
 s.status AS seller_status,u.status AS owner_status,c.active AS category_active
 FROM cart_items ci JOIN product_skus k ON k.id=ci.sku_id JOIN products p ON p.id=k.product_id
 JOIN seller_profiles s ON s.id=p.seller_id JOIN users u ON u.id=s.user_id JOIN categories c ON c.id=p.category_id
 WHERE ci.buyer_id=p_buyer ORDER BY k.id FOR UPDATE OF k,p,s,u,c
 LOOP
 IF NOT r.sku_active OR r.product_status<>'published' OR r.seller_status<>'approved' OR r.owner_status<>'active' OR NOT r.category_active OR r.stock<r.quantity THEN
 RAISE EXCEPTION 'Unavailable item or insufficient stock: %',r.sku_id;
 END IF;
 SELECT id INTO v_group FROM seller_orders WHERE order_id=v_order AND seller_id=r.seller_id;
 IF NOT FOUND THEN
 INSERT INTO seller_orders(order_id,seller_id,fulfillment_method,recipient,phone,district,city_or_area,address_line,landmark)
 VALUES(v_order,r.seller_id,p_fulfillment,a.recipient,a.phone,a.district,a.city_or_area,a.address_line,a.landmark) RETURNING id INTO v_group;
 END IF;
 INSERT INTO order_items(seller_order_id,seller_id,product_id,sku_id,product_name,sku_label,sku_options,quantity,unit_price)
 VALUES(v_group,r.seller_id,r.product_id,r.sku_id,r.name,r.label,r.options,r.quantity,r.unit_price);
 UPDATE product_skus SET stock=stock-r.quantity WHERE id=r.sku_id;
 v_count:=v_count+1;
 END LOOP;
 IF v_count<>v_expected THEN RAISE EXCEPTION 'Cart changed or invalid item'; END IF;
 SELECT original_total INTO v_total FROM v_order_totals WHERE id=v_order;
 INSERT INTO payments(order_id,method_code,amount,request_key) VALUES(v_order,p_method,v_total,p_request);
 DELETE FROM cart_items WHERE buyer_id=p_buyer;
 PERFORM set_config('marketplace.actor_id','',true);
 PERFORM set_config('marketplace.stock_reason','',true);
 PERFORM set_config('marketplace.status_reason','',true);
 RETURN v_order;
END; $$;

-- Demo only: never use this function to confirm a real payment.
CREATE FUNCTION confirm_demo_payment(p_buyer uuid,p_payment uuid,p_event text) RETURNS uuid
LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
DECLARE p payments%ROWTYPE; v_order uuid;
BEGIN
 IF NOT is_active_role(p_buyer,'buyer') OR p_event IS NULL OR btrim(p_event)='' THEN RAISE EXCEPTION 'Invalid buyer or event'; END IF;
 SELECT order_id INTO v_order FROM payments WHERE id=p_payment;
 PERFORM 1 FROM orders WHERE id=v_order AND buyer_id=p_buyer FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found for buyer'; END IF;
 SELECT * INTO p FROM payments WHERE id=p_payment FOR UPDATE;
 IF p.method_code<>'demo' THEN RAISE EXCEPTION 'Not a demo payment'; END IF;
 IF EXISTS(SELECT 1 FROM payment_events WHERE payment_id=p_payment AND event_key=p_event) THEN RETURN p_payment; END IF;
 IF p.status='paid' THEN RETURN p_payment; END IF;
 IF p.status<>'pending' OR p.amount<>(SELECT active_total FROM v_order_totals WHERE id=v_order) THEN RAISE EXCEPTION 'Payment not payable'; END IF;
 UPDATE payments SET status='paid',paid_at=now() WHERE id=p_payment;
 INSERT INTO payment_events(payment_id,event_key,event_type) VALUES(p_payment,p_event,'demo_confirmed');
 RETURN p_payment;
END; $$;

-- Cancel whole seller groups before processing. Paid orders require a separately
-- implemented refund workflow; never silently mark a real payment refunded.
CREATE FUNCTION cancel_seller_order(p_actor uuid,p_group uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
DECLARE g seller_orders%ROWTYPE; v_buyer uuid; v_order uuid; v_remaining numeric; p payments%ROWTYPE; r record;
BEGIN
 SELECT order_id INTO v_order FROM seller_orders WHERE id=p_group;
 SELECT buyer_id INTO v_buyer FROM orders WHERE id=v_order FOR UPDATE;
 SELECT * INTO g FROM seller_orders WHERE id=p_group FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Seller order not found'; END IF;
 IF NOT (is_active_role(p_actor,'admin') OR (p_actor=v_buyer AND is_active_role(p_actor,'buyer')) OR
 (is_active_role(p_actor,'seller') AND EXISTS(SELECT 1 FROM seller_profiles WHERE id=g.seller_id AND user_id=p_actor))) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF g.status='cancelled' THEN RETURN; END IF;
 IF g.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'Order already being fulfilled'; END IF;
 IF EXISTS(SELECT 1 FROM payments WHERE order_id=v_order AND status IN ('paid','partially_refunded','refunded')) THEN RAISE EXCEPTION 'Paid order needs refund workflow'; END IF;
 PERFORM set_config('marketplace.actor_id',p_actor::text,true);
 PERFORM set_config('marketplace.stock_reason','cancellation:'||p_group::text,true);
 PERFORM set_config('marketplace.status_reason',coalesce(p_reason,'cancelled'),true);
 FOR r IN SELECT i.sku_id,i.quantity FROM order_items i JOIN product_skus k ON k.id=i.sku_id WHERE i.seller_order_id=p_group ORDER BY k.id FOR UPDATE OF k LOOP
 UPDATE product_skus SET stock=stock+r.quantity WHERE id=r.sku_id;
 END LOOP;
 UPDATE seller_orders SET status='cancelled' WHERE id=p_group;
 SELECT active_total INTO v_remaining FROM v_order_totals WHERE id=v_order;
 SELECT * INTO p FROM payments WHERE order_id=v_order AND status='pending' FOR UPDATE;
 IF FOUND THEN
 UPDATE payments SET status='cancelled' WHERE id=p.id;
 IF v_remaining>0 THEN INSERT INTO payments(order_id,method_code,amount,request_key) VALUES(v_order,p.method_code,v_remaining,gen_random_uuid()); END IF;
 END IF;
 PERFORM set_config('marketplace.actor_id','',true);
 PERFORM set_config('marketplace.stock_reason','',true);
 PERFORM set_config('marketplace.status_reason','',true);
END; $$;
CREATE FUNCTION advance_seller_order(p_actor uuid,p_group uuid,p_status fulfillment_state,p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
DECLARE g seller_orders%ROWTYPE; v_order uuid;
BEGIN
 IF p_status IS NULL OR p_status='cancelled' THEN RAISE EXCEPTION 'Use cancellation function'; END IF;
 SELECT order_id INTO v_order FROM seller_orders WHERE id=p_group;
 PERFORM 1 FROM orders WHERE id=v_order FOR UPDATE;
 SELECT * INTO g FROM seller_orders WHERE id=p_group FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Seller order not found'; END IF;
 IF NOT (is_active_role(p_actor,'admin') OR (is_active_role(p_actor,'seller') AND EXISTS(SELECT 1 FROM seller_profiles WHERE id=g.seller_id AND user_id=p_actor AND status='approved'))) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF g.status=p_status THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM payments WHERE order_id=v_order AND (status='paid' OR (method_code='cod' AND status='pending'))) THEN RAISE EXCEPTION 'Payment must be confirmed before fulfilment'; END IF;
 PERFORM set_config('marketplace.actor_id',p_actor::text,true);
 PERFORM set_config('marketplace.status_reason',coalesce(p_reason,''),true);
 UPDATE seller_orders SET status=p_status WHERE id=p_group;
 PERFORM set_config('marketplace.actor_id','',true);
 PERFORM set_config('marketplace.status_reason','',true);
END; $$;
-- Prevent refunds being attached to unrelated orders; processing/caps require the
-- future refund service (no refund processing API is exposed by this migration).
CREATE FUNCTION refund_group_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN
 IF NEW.seller_order_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM payments p JOIN seller_orders s ON s.order_id=p.order_id WHERE p.id=NEW.payment_id AND s.id=NEW.seller_order_id) THEN RAISE EXCEPTION 'Refund group/payment mismatch'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER refund_group_guard BEFORE INSERT OR UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION refund_group_guard();
-- Orders and seller groups must have children at transaction completion.
CREATE FUNCTION require_order_children() RETURNS trigger LANGUAGE plpgsql SET search_path=marketplace,pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='orders' THEN
 IF NOT EXISTS(SELECT 1 FROM seller_orders WHERE order_id=NEW.id) THEN RAISE EXCEPTION 'Order requires seller groups'; END IF;
 ELSE
 IF NOT EXISTS(SELECT 1 FROM order_items WHERE seller_order_id=NEW.id) THEN RAISE EXCEPTION 'Seller order requires items'; END IF;
 END IF; RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER order_nonempty AFTER INSERT ON orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_order_children();
CREATE CONSTRAINT TRIGGER seller_order_nonempty AFTER INSERT ON seller_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_order_children();
-- No public grants. Migration owner is not an appropriate application credential.
REVOKE ALL ON ALL TABLES IN SCHEMA marketplace FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA marketplace FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA marketplace FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA marketplace REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
INSERT INTO schema_migrations(version,description) VALUES(1,'Initial multi-vendor marketplace and recommendation data foundation');
COMMIT;
