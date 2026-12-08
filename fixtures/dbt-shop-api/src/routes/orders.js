const express = require('express');
const router = express.Router();

// Invented: the API refreshes the order totals through a Snowflake procedure.
router.post('/orders/refresh', async (req, res) => {
  await req.snowflake.execute({ sqlText: "CALL ops.refresh_order_totals(?)", binds: [req.body.runDate] });
  res.status(202).json({ started: true });
});

// A bare word is not a call: this table name is not linked.
router.get('/orders', async (req, res) => {
  const rows = await req.snowflake.execute({ sqlText: 'SELECT * FROM marts.orders' });
  res.json(rows);
});

// A procedure named only by its name, without CALL or a schema, is not guessed at.
router.get('/audit', async (req, res) => {
  await req.snowflake.run('log_run');
  res.json({});
});

module.exports = router;
