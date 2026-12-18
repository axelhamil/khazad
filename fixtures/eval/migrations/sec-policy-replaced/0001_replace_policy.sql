DROP POLICY "own_documents" ON "documents" CASCADE;--> statement-breakpoint
CREATE POLICY "own_documents" ON "documents" AS PERMISSIVE FOR ALL TO public USING ("documents"."owner_id" = current_setting('app.user_id')::int);
