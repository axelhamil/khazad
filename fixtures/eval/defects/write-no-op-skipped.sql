UPDATE orders SET status = 'delivered' WHERE id <= 30000 AND status <> 'delivered';
