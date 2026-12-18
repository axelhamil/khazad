ALTER TABLE "documents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY "own_notes" ON "notes" CASCADE;--> statement-breakpoint
CREATE POLICY "own_notes" ON "notes" AS PERMISSIVE FOR ALL TO public USING ("notes"."owner_id" = current_setting('app.user_id')::int);--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "documents" TO "app";--> statement-breakpoint
GRANT USAGE ON SCHEMA "public" TO PUBLIC;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT SELECT ON TABLES TO "app";--> statement-breakpoint
CREATE OR REPLACE FUNCTION "document_count"() RETURNS bigint
	LANGUAGE sql
	SECURITY DEFINER
	SET search_path = pg_catalog, pg_temp
AS $$ SELECT count(*) FROM public.documents $$;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS "pgcrypto";--> statement-breakpoint
ALTER ROLE "app" NOBYPASSRLS;--> statement-breakpoint
ALTER ROLE "app" WITH NOSUPERUSER;
