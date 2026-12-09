-- Read-only inspection of the installed schema.
SELECT current_database() AS database_name, current_user AS database_role, version() AS postgres_version;
SELECT * FROM marketplace.schema_migrations ORDER BY version;
SELECT table_type, count(*) AS total FROM information_schema.tables WHERE table_schema='marketplace' GROUP BY table_type ORDER BY table_type;
SELECT table_name, table_type FROM information_schema.tables WHERE table_schema='marketplace' ORDER BY table_type,table_name;
SELECT contype AS constraint_type,count(*) FROM pg_constraint WHERE connamespace='marketplace'::regnamespace GROUP BY contype ORDER BY contype;
SELECT code,label,enabled,is_demo FROM marketplace.payment_methods ORDER BY code;
SELECT count(*) AS registered_users FROM marketplace.users;
