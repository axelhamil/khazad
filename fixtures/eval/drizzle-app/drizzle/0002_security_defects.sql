ALTER TABLE "notes" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY "own_documents" ON "documents" CASCADE;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "notes" TO PUBLIC;--> statement-breakpoint
GRANT USAGE, CREATE ON SCHEMA "public" TO PUBLIC;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT SELECT ON TABLES TO PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "note_count"() RETURNS bigint
	LANGUAGE sql
	SECURITY DEFINER
AS $$ SELECT count(*) FROM notes $$;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS "dblink";--> statement-breakpoint
ALTER ROLE "app" BYPASSRLS;--> statement-breakpoint
ALTER ROLE "app" WITH SUPERUSER;
