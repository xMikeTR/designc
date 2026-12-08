const express = require('express');
const ordersRouter = require('./routes/orders');

const app = express();
app.use(express.json());
app.use('/api', ordersRouter);

app.listen(5030, () => console.log('shop-api listening on 5030'));

module.exports = app;
