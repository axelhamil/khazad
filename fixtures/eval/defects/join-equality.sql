-- Control: the same two sides joined on an equality, no Join Filter.
SELECT o.id AS order_id, i.id AS invoice_id FROM orders o JOIN invoices i ON o.user_id = i.user_id WHERE o.id <= 200 AND i.id <= 200;
