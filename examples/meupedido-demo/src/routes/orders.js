const express = require("express");
const pool = require("../db");

const router = express.Router();

// Creates a new order from the shopping cart
router.post("/", async (req, res) => {
  const { items } = req.body;

  let total = 0;
  for (const item of items) {
    total += item.price * item.quantity;
  }

  const result = await pool.query(
    "INSERT INTO orders (user_id, total) VALUES ($1, $2) RETURNING id",
    [req.user.id, total]
  );

  res.status(201).json({ orderId: result.rows[0].id, total });
});

module.exports = router;
