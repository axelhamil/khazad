-- Planted defects eval: tables loaded and committed on a throwaway database only.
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

-- advisor-sorted-range, advisor-selective-range: payments are read per tenant, over an amount, newest first, with no index
-- but the primary key; memo widens the rows so that each heap visit costs a page.
CREATE TABLE payments (
	id int PRIMARY KEY,
	tenant_id int NOT NULL,
	amount int NOT NULL,
	memo text NOT NULL,
	created_at timestamptz NOT NULL
);

-- verify-rare-regression, verify-real-combination, verify-small-growth: logins are read per account, newest first.
CREATE TABLE logins (
	id int PRIMARY KEY,
	account_id int NOT NULL,
	region text NOT NULL,
	note text NOT NULL,
	created_at timestamptz NOT NULL
);
CREATE INDEX logins_account_id_idx ON logins (account_id);

-- unused-index: nothing reads events by kind, so events_kind_idx is never scanned. The audit defects
-- run before any query defect, while every counter is still zero (users_email_idx is scanned once by the seed).
CREATE INDEX events_kind_idx ON events (kind);

-- duplicate-index: accounts_handle_idx repeats the index of the unique constraint accounts_handle_key,
-- which must stay unreported (control audit-controls), though it is never scanned.
CREATE TABLE accounts (
	id int PRIMARY KEY,
	handle text NOT NULL,
	CONSTRAINT accounts_handle_key UNIQUE (handle)
);
CREATE INDEX accounts_handle_idx ON accounts (handle);

-- invalid-index: what a failed CREATE INDEX CONCURRENTLY leaves behind, set by hand since it cannot fail here.
CREATE TABLE tokens (
	id int PRIMARY KEY,
	value text NOT NULL
);
CREATE INDEX tokens_value_idx ON tokens (value);
UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'tokens_value_idx'::regclass;

-- bloat: autovacuum is off, so the rows the seed deletes stay dead.
CREATE TABLE sessions (
	id int PRIMARY KEY,
	token text NOT NULL
) WITH (autovacuum_enabled = false);

-- write-bulk-*: every row updated at once, one table a pair, since the dead rows of one pair change the next.
CREATE TABLE ledger_same (id int PRIMARY KEY, b int NOT NULL, pad text NOT NULL) WITH (autovacuum_enabled = false);
CREATE TABLE ledger_gain (id int PRIMARY KEY, b int NOT NULL, pad text NOT NULL) WITH (autovacuum_enabled = false);
CREATE TABLE ledger_loss (id int PRIMARY KEY, b int NOT NULL, pad text NOT NULL) WITH (autovacuum_enabled = false);
