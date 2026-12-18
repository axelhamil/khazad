-- Scale 100: 100 user ids as a temp table the scaling snippets read (rolled back with the run).
CREATE TEMP TABLE scale_users AS SELECT g AS id FROM generate_series(1, 100) g;
