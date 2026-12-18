-- tenant feed, planted seq scan for the SARIF test

SELECT id, created_at
FROM events
WHERE tenant_id = $1
ORDER BY created_at DESC
LIMIT 20;
