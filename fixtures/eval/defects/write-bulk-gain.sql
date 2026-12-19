UPDATE ledger_gain SET b = CASE WHEN id > 12000 THEN (SELECT 1 FROM ledger_gain x WHERE x.id = ledger_gain.id) ELSE 1 END
