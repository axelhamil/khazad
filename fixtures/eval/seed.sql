-- Deterministic: setseed first, then random() and generate_series only; dates from a fixed origin.
SELECT setseed(0.42);

INSERT INTO users (id, email, name, created_at)
SELECT g,
       'User' || g || '@Example.com',
       'user ' || g || ' ' || repeat(chr(97 + (random() * 25)::int), 320),
       timestamptz '2025-01-01 00:00:00+00' + g * interval '1 minute'
FROM generate_series(1, 200000) g;

-- status is skewed for generic-plan-regression: 'pending' is 0.02 % of the rows, every other order is 'delivered'.
INSERT INTO orders (id, user_id, status, total, created_at)
SELECT g,
       1 + (random() * 199999)::int,
       CASE WHEN random() < 0.0002 THEN 'pending' ELSE 'delivered' END,
       round((random() * 500)::numeric, 2),
       timestamptz '2025-01-01 00:00:00+00' + g * interval '1 minute'
FROM generate_series(1, 200000) g;

INSERT INTO invoices (id, user_id, amount, created_at)
SELECT g,
       1 + (random() * 199999)::int,
       round((random() * 500)::numeric, 2),
       timestamptz '2025-01-01 00:00:00+00' + g * interval '1 hour'
FROM generate_series(1, 20000) g;

-- 1,000 tenants of 200 events each, spread over the whole table, so only (tenant_id, created_at) reads 20 rows.
INSERT INTO events (id, tenant_id, kind, created_at)
SELECT g,
       1 + g % 1000,
       CASE WHEN g % 3 = 0 THEN 'click' ELSE 'view' END,
       timestamptz '2025-01-01 00:00:00+00' + g * interval '1 minute'
FROM generate_series(1, 200000) g;

-- 20 tenants of 10,000 payments each, amounts uniform on 0..10000 whatever the date: amount > 9500 keeps 5 % of a tenant.
INSERT INTO payments (id, tenant_id, amount, memo, created_at)
SELECT g,
       1 + g % 20,
       (random() * 10000)::int,
       repeat('x', 100),
       timestamptz '2025-01-01 00:00:00+00' + g * interval '1 minute'
FROM generate_series(1, 200000) g;

-- Account 1 has 15 % of the logins, 19 accounts about 4 % each, 20,000 accounts a single one: every common account is in
-- most_common_vals, the single ones only in histogram_bounds. The region follows the account: 1 is 'us', the others 'eu',
-- so the most common account and the most common region share no row.
INSERT INTO logins (id, account_id, region, note, created_at)
SELECT g,
       account_id,
       CASE WHEN account_id = 1 THEN 'us' ELSE 'eu' END,
       repeat('x', 100),
       timestamptz '2025-01-01 00:00:00+00' + g * interval '1 minute'
FROM (
  SELECT g,
         CASE WHEN g % 10 = 0 THEN 1000 + g WHEN g % 20 IN (1, 2, 3) THEN 1 ELSE 2 + (g / 20) % 19 END AS account_id
  FROM generate_series(1, 200000) g
) accounts;

-- bloat: 80 % of the sessions are deleted and never vacuumed.
INSERT INTO sessions (id, token)
SELECT g, md5(g::text) FROM generate_series(1, 50000) g;
DELETE FROM sessions WHERE id % 5 <> 0;

-- One indexed read of users: the used-index control of the audit (idx_scan of users_email_idx > 0).
BEGIN;
SET LOCAL enable_seqscan = off;
SELECT count(*) FROM users WHERE email = 'User1@Example.com';
COMMIT;

-- No ANALYZE here: the runner analyzes from a new connection once this load committed, like a dev database.

INSERT INTO ledger_same SELECT g, 0, repeat('x', 200) FROM generate_series(1, 20000) g;
INSERT INTO ledger_gain SELECT g, 0, repeat('x', 200) FROM generate_series(1, 20000) g;
INSERT INTO ledger_loss SELECT g, 0, repeat('x', 200) FROM generate_series(1, 20000) g;
