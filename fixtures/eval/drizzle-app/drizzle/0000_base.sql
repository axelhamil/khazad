CREATE TABLE "documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" integer NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" integer NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "own_documents" ON "documents" AS PERMISSIVE FOR SELECT TO public USING ("documents"."owner_id" = current_setting('app.user_id')::int);--> statement-breakpoint
CREATE POLICY "own_notes" ON "notes" AS PERMISSIVE FOR SELECT TO public USING ("notes"."owner_id" = current_setting('app.user_id')::int);
