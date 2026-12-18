CREATE TABLE users (id serial PRIMARY KEY, email text NOT NULL, city text NOT NULL, score int NOT NULL);
CREATE INDEX users_email_idx ON users (email);
INSERT INTO users (email, city, score)
SELECT 'user' || g || '@example.com', CASE WHEN g % 500 = 0 THEN 'lyon' ELSE 'paris' END, g % 100
FROM generate_series(1, 200000) g;
ANALYZE users;
