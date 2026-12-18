-- A user without order nor invoice: the delete passes its foreign keys, whose checks still read the child tables.
INSERT INTO users (id, email, name, created_at) VALUES (200001, 'User200001@Example.com', 'user 200001', '2026-01-01');
