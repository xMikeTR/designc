-- Core tables of the invented shop warehouse.
CREATE OR REPLACE TABLE core.customers (
  customer_id NUMBER(38,0) NOT NULL PRIMARY KEY,
  email       VARCHAR(255) UNIQUE COMMENT 'Login address',
  country     VARCHAR DEFAULT 'GB'
) COMMENT = 'One row per customer';

CREATE OR REPLACE TRANSIENT TABLE core.orders (
  order_id     NUMBER NOT NULL,
  customer_id  NUMBER NOT NULL REFERENCES core.customers (customer_id),
  status       VARCHAR(20),
  total_amount NUMBER(12,2),
  placed_at    TIMESTAMP_NTZ,
  CONSTRAINT pk_orders PRIMARY KEY (order_id),
  CONSTRAINT chk_total CHECK (total_amount >= 0)
);

CREATE TABLE IF NOT EXISTS core.order_totals (
  customer_id NUMBER,
  total NUMBER(14,2)
);

CREATE TEMPORARY TABLE scratch.tmp_load (x INT);
