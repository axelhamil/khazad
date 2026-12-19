WITH gone AS (DELETE FROM tallies WHERE k + 0 = 5 RETURNING 1) SELECT count(*) FROM gone
