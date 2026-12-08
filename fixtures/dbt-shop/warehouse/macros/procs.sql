{% macro create_refresh_proc() %}
CREATE OR REPLACE SECURE PROCEDURE ops.refresh_order_totals(run_date DATE)
RETURNS STRING
LANGUAGE SQL
AS
$$
BEGIN
  DELETE FROM marts.orders WHERE ordered_at < :run_date;
  INSERT INTO stg_orders SELECT * FROM raw_shop.orders;
  CALL ops.log_run('refresh');
  RETURN 'done';
END;
$$;
{% endmacro %}

CREATE PROCEDURE ops.log_run(msg STRING)
RETURNS STRING
LANGUAGE SQL
AS 'BEGIN INSERT INTO audit_log VALUES (:msg); RETURN ''ok''; END';
