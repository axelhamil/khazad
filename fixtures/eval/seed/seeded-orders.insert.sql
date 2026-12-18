-- khazad seed generator 1, seed "eval", scale 1, 1 tables

INSERT INTO "public"."seeded_orders" ("id", "tenant_id", "status", "created_at") OVERRIDING SYSTEM VALUE
SELECT
	((p.i - 1) + 1)::integer,
	((p.j1 % 1000) + 1)::integer,
	CASE WHEN p.j2 < 299940 THEN 'delivered'::text ELSE 'pending'::text END,
	(TIMESTAMPTZ '2000-01-01 00:00:00+00' + (p.i - 1) * INTERVAL '1 minute')::timestamp with time zone
FROM (
	SELECT p.i, ((p.i - 1) * 41227933 + 116704) % 300000 AS j1, ((p.i - 1) * 58227523 + 88628) % 300000 AS j2
	FROM generate_series(1::bigint, 300000) AS p(i)
) AS p;
