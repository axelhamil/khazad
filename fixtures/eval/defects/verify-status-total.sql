-- Largest orders of a status: status is skewed ('delivered' 99.98 %, 'pending' 0.02 %), so a fix must hold
-- on the hot value and on the cold one; verify measures both from pg_stats and the given 'pending'.
SELECT id, user_id, total FROM orders WHERE status = $1 ORDER BY total DESC, id DESC LIMIT 20;
