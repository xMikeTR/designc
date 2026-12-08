CREATE TABLE audit.run_log (run_id NUMBER NOT NULL, note VARCHAR);
-- same name, other schema: a bare "orders" must not resolve by guessing
CREATE TABLE archive.orders (order_id NUMBER);
