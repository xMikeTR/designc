CREATE OR REPLACE SECURE VIEW core.v_customer_orders (customer_id, orders) COMMENT = 'Order counts' AS
WITH recent AS (SELECT * FROM core.orders WHERE placed_at > DATEADD(day, -30, CURRENT_DATE))
SELECT c.customer_id, COUNT(*) AS orders
FROM core.customers c
JOIN recent r ON r.customer_id = c.customer_id
GROUP BY c.customer_id;

CREATE VIEW core.v_bare AS SELECT * FROM orders;
