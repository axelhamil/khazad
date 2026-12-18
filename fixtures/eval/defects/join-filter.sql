-- 200 x 200 order and invoice pairs tested against an inequality: the Join Filter discards almost all 40,000.
SELECT o.id AS order_id, i.id AS invoice_id FROM orders o JOIN invoices i ON o.total > i.amount + 499.9 WHERE o.id <= 200 AND i.id <= 200;
