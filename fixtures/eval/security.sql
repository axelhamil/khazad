-- Planted security defects of audit --security, committed after schema.sql by the bench only: it creates
-- a role and extensions, which a --setup refuses, so it stays out of schema.sql.

-- Each planted defect sits next to its control. The defect run takes postgres as app role (superuser,
-- BYPASSRLS, CREATEROLE, CREATEDB, owner of every table here), the control run khazad_eval_app, a plain
-- role created once per server and reset here.
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'khazad_eval_app') THEN
		CREATE ROLE khazad_eval_app NOLOGIN;
	END IF;
END
$$;
ALTER ROLE khazad_eval_app NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;

CREATE SCHEMA sec;
-- schema_create_to_public: every role can create in sec_open, not in sec.
CREATE SCHEMA sec_open;
GRANT CREATE ON SCHEMA sec_open TO PUBLIC;

-- app_role_owns_rls_table: the owner skips the policy of tenant_notes, not of tenant_secrets (FORCE).
CREATE TABLE sec.tenant_notes (id int PRIMARY KEY, tenant_id int NOT NULL);
ALTER TABLE sec.tenant_notes ENABLE ROW LEVEL SECURITY;
CREATE TABLE sec.tenant_secrets (id int PRIMARY KEY, tenant_id int NOT NULL);
ALTER TABLE sec.tenant_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE sec.tenant_secrets FORCE ROW LEVEL SECURITY;

-- public_table_grant: price_list is granted to PUBLIC, audit_log to one role only.
CREATE TABLE sec.price_list (id int PRIMARY KEY);
GRANT SELECT ON sec.price_list TO PUBLIC;
CREATE TABLE sec.audit_log (id int PRIMARY KEY);
GRANT SELECT ON sec.audit_log TO khazad_eval_app;

-- security_definer_search_path: definer_open runs for PUBLIC with the caller's search_path; definer_pinned
-- sets it, definer_revoked is not executable by PUBLIC. function_in_writable_schema: postgres can create in sec.
CREATE FUNCTION sec.definer_open() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1';
CREATE FUNCTION sec.definer_pinned() RETURNS int LANGUAGE sql SECURITY DEFINER
	SET search_path = pg_catalog, pg_temp AS 'SELECT 1';
CREATE FUNCTION sec.definer_revoked() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1';
REVOKE EXECUTE ON FUNCTION sec.definer_revoked() FROM PUBLIC;

-- external_access_extension: dblink reaches other servers, pgcrypto stays inside.
CREATE EXTENSION dblink;
CREATE EXTENSION pgcrypto;

-- sensitive_column_plain_text: password is plain text, password_hash a hash, reset_token not text.
CREATE TABLE sec.accounts (id int PRIMARY KEY, password text, password_hash text, reset_token bytea);

-- public_default_privileges: new tables in sec_open go to PUBLIC, those in sec to one role. Last, so the
-- tables above keep their own grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA sec_open GRANT SELECT ON TABLES TO PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA sec GRANT SELECT ON TABLES TO khazad_eval_app;
