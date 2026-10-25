const express = require("express");
const pool = require("../db");

const router = express.Router();

// Returns the profile and saved address of an account
router.get("/:id", async (req, res) => {
  const result = await pool.query(
    "SELECT id, name, email, phone, address FROM accounts WHERE id = $1",
    [req.params.id]
  );

  if (result.rows.length === 0) {
    return res.status(404).json({ error: "Account not found" });
  }

  res.json(result.rows[0]);
});

module.exports = router;
