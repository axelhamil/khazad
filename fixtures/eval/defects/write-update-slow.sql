UPDATE users SET name = 'renamed' WHERE lower(email) IN ('user10@example.com', 'user20@example.com');
