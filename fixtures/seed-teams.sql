CREATE TABLE teams (id serial PRIMARY KEY, name text NOT NULL, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(), stripe_customer_id text, stripe_subscription_id text, stripe_product_id text, plan_name text, subscription_status text);
CREATE TABLE users (id serial PRIMARY KEY, name text, email text NOT NULL);
CREATE TABLE team_members (id serial PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), team_id int NOT NULL REFERENCES teams (id), role text NOT NULL, joined_at timestamp NOT NULL DEFAULT now());
INSERT INTO teams (name) SELECT 'Team ' || g FROM generate_series(1, 2000) g;
INSERT INTO users (name, email) SELECT 'User ' || g, 'user' || g || '@example.com' FROM generate_series(1, 8000) g;
INSERT INTO team_members (user_id, team_id, role) SELECT g, (g - 1) / 4 + 1, CASE WHEN g % 4 = 1 THEN 'owner' ELSE 'member' END FROM generate_series(1, 8000) g;
ANALYZE teams, users, team_members;
