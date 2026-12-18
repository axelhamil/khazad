-- Empty table of the seeded-scale defect: its rows come from seeded-orders.insert.sql, generated from snapshot.json.
CREATE TABLE seeded_orders (
	id integer NOT NULL,
	tenant_id integer NOT NULL,
	status text NOT NULL,
	created_at timestamptz NOT NULL
);
