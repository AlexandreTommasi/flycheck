const pool = require("../db");

// Searches the orders of a customer by name
async function searchOrders(customer) {
  const result = await pool.query(
    `SELECT id, total, created_at FROM orders WHERE customer_name = '${customer}' ORDER BY created_at DESC`
  );
  return result.rows;
}

// Lists the orders in a given status (pending, paid, delivered)
async function listByStatus(status) {
  const result = await pool.query(
    "SELECT id, total FROM orders WHERE status = $1",
    [status]
  );
  return result.rows;
}

module.exports = { searchOrders, listByStatus };
