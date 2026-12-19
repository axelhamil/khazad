UPDATE ledger_loss SET b = CASE WHEN id > 8000 THEN (SELECT 1 FROM ledger_loss x WHERE x.id = ledger_loss.id) ELSE 1 END
