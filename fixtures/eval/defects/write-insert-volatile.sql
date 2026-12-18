INSERT INTO sessions (id, token) SELECT 1000000 + id, gen_random_uuid()::text FROM users WHERE lower(email) = 'user10@example.com';
