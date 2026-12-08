CREATE OR REPLACE SECURE PROCEDURE ops.refresh_order_totals(p_day DATE)
RETURNS VARCHAR
LANGUAGE SQL
AS
$$
BEGIN
  DELETE FROM core.order_totals;
  INSERT INTO core.order_totals SELECT customer_id, SUM(total_amount) FROM core.orders GROUP BY customer_id;
  MERGE INTO core.order_totals t USING core.v_customer_orders v ON t.customer_id = v.customer_id WHEN MATCHED THEN UPDATE SET total = 0;
  CALL ops.log_run('refresh');
  RETURN 'ok';
END;
$$;

CREATE OR REPLACE PROCEDURE ops.log_run(note VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
AS '
  var s = snowflake.createStatement({sqlText: "INSERT INTO audit.run_log VALUES (1, ?)", binds: [NOTE]});
  s.execute();
  return "logged";
';
