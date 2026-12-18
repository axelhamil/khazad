INSERT INTO sessions (id, token) SELECT 1000000 + id, gen_random_uuid()::text FROM users WHERE email = 'User10@Example.com';
