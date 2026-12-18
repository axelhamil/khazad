CREATE OR REPLACE FUNCTION "document_count"() RETURNS bigint
	LANGUAGE sql
	SECURITY DEFINER
AS $$ SELECT count(*) FROM documents $$;
