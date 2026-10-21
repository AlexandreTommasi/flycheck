const express = require("express");
const authMiddleware = require("./middleware/auth");
const accountsRouter = require("./routes/accounts");
const ordersRouter = require("./routes/orders");
const reportsRouter = require("./routes/reports");
const { searchOrders } = require("./services/orderSearch");

const app = express();
app.use(express.json());
app.use(express.static("public"));

app.use("/api/accounts", authMiddleware, accountsRouter);
app.use("/api/orders", authMiddleware, ordersRouter);
app.use("/api/reports", authMiddleware, reportsRouter);

app.get("/api/search", authMiddleware, async (req, res) => {
  const results = await searchOrders(req.query.customer);
  res.json(results);
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`MeuPedido running on port ${port}`);
});
