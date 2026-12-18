-- Planted defects eval: three tables, loaded and committed on a throwaway database only.
-- The audit defects are planted here, the query defects live in defects/*.sql.

CREATE TABLE users (
	id int PRIMARY KEY,
	email text NOT NULL,
	name text NOT NULL,
	created_at timestamptz NOT NULL
);
CREATE INDEX users_email_idx ON users (email);

-- fk-no-index: orders.user_id references users without any index starting with it.
CREATE TABLE orders (
	id int PRIMARY KEY,
	user_id int NOT NULL REFERENCES users (id),
	status text NOT NULL,
	total numeric(10, 2) NOT NULL,
	created_at timestamptz NOT NULL
);
CREATE INDEX orders_status_idx ON orders (status);

-- redundant-index: invoices_user_id_idx is a leading prefix of invoices_user_id_created_at_idx.
CREATE TABLE invoices (
	id int PRIMARY KEY,
	user_id int NOT NULL REFERENCES users (id),
	amount numeric(10, 2) NOT NULL,
	created_at timestamptz NOT NULL
);
CREATE INDEX invoices_user_id_idx ON invoices (user_id);
CREATE INDEX invoices_user_id_created_at_idx ON invoices (user_id, created_at);

-- advisor-tenant-order: events is read per tenant, newest first, with no index but its primary key.
CREATE TABLE events (
	id int PRIMARY KEY,
	tenant_id int NOT NULL,
	kind text NOT NULL,
	created_at timestamptz NOT NULL
);
