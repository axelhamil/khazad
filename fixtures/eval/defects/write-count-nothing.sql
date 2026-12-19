WITH gone AS (DELETE FROM tallies WHERE k = -2 RETURNING 1) SELECT count(*) FROM gone
