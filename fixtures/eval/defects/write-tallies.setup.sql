-- A column named like an alias of the capture (n), and functions a SELECT calls to write.
CREATE TABLE tallies (id int PRIMARY KEY, k int NOT NULL, v int NOT NULL, n jsonb NOT NULL, pad text NOT NULL);
INSERT INTO tallies SELECT g, g % 1000, 0, '{"a": 1}', repeat('x', 200) FROM generate_series(1, 20000) g;
CREATE INDEX tallies_k_idx ON tallies (k);
CREATE FUNCTION mark_slow(wanted int, value int) RETURNS void LANGUAGE sql AS 'UPDATE tallies SET v = value WHERE k + 0 = wanted';
CREATE FUNCTION mark_fast(wanted int, value int) RETURNS void LANGUAGE sql AS 'UPDATE tallies SET v = value WHERE k = wanted';
ANALYZE tallies;
