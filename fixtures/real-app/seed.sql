SELECT setseed(0.22);

INSERT INTO teams (name, created_at, updated_at, stripe_customer_id, stripe_subscription_id, stripe_product_id, plan_name, subscription_status)
SELECT
	'Team ' || i,
	timestamp '2025-01-01' + (i % 365) * interval '1 day',
	timestamp '2025-01-01' + (i % 365) * interval '1 day',
	CASE WHEN i % 4 = 0 THEN NULL ELSE 'cus_' || i END,
	CASE WHEN i % 4 = 0 THEN NULL ELSE 'sub_' || i END,
	CASE WHEN i % 4 = 0 THEN NULL ELSE 'prod_' || (i % 2) END,
	CASE WHEN i % 4 = 0 THEN NULL WHEN i % 2 = 0 THEN 'Base' ELSE 'Plus' END,
	CASE WHEN i % 4 = 0 THEN NULL WHEN i % 10 = 1 THEN 'canceled' ELSE 'active' END
FROM generate_series(1, 50000) AS i;

INSERT INTO users (name, email, password_hash, role, created_at, updated_at, deleted_at)
SELECT
	'User ' || i,
	'user' || i || '@example.com',
	'$2a$10$' || md5(i::text),
	CASE WHEN i % 4 = 1 THEN 'owner' ELSE 'member' END,
	timestamp '2025-01-01' + (i % 365) * interval '1 day',
	timestamp '2025-01-01' + (i % 365) * interval '1 day',
	CASE WHEN i % 50 = 0 THEN timestamp '2025-12-01' ELSE NULL END
FROM generate_series(1, 200000) AS i;

INSERT INTO team_members (user_id, team_id, role, joined_at)
SELECT i, (i - 1) / 4 + 1, CASE WHEN i % 4 = 1 THEN 'owner' ELSE 'member' END, timestamp '2025-01-01' + (i % 365) * interval '1 day'
FROM generate_series(1, 200000) AS i;

INSERT INTO team_members (user_id, team_id, role, joined_at)
SELECT 1 + floor(random() * 200000)::int, 1 + floor(random() * 50000)::int, 'member', timestamp '2025-06-01'
FROM generate_series(1, 20000);

INSERT INTO activity_logs (team_id, user_id, action, timestamp, ip_address)
SELECT
	(u - 1) / 4 + 1,
	u,
	(ARRAY['SIGN_IN', 'SIGN_OUT', 'SIGN_UP', 'UPDATE_ACCOUNT', 'UPDATE_PASSWORD', 'INVITE_TEAM_MEMBER'])[1 + floor(random() * 6)::int],
	timestamp '2025-01-01' + random() * interval '365 days',
	'10.0.' || (u % 256) || '.' || (u % 199)
FROM (SELECT 1 + floor(random() * 200000)::int AS u FROM generate_series(1, 1000000)) AS picks;

INSERT INTO invitations (team_id, email, role, invited_by, invited_at, status)
SELECT
	1 + floor(random() * 50000)::int,
	'invitee' || i || '@example.com',
	'member',
	1 + floor(random() * 200000)::int,
	timestamp '2025-01-01' + random() * interval '365 days',
	CASE WHEN i % 3 = 0 THEN 'accepted' ELSE 'pending' END
FROM generate_series(1, 50000) AS i;
