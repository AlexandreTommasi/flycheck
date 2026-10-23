const express = require("express");

const router = express.Router();

// Lets managers write their own formula for the sales report,
// for example "sales * 0.9 - returns"
router.post("/custom", (req, res) => {
  const { formula, sales, returns } = req.body;

  try {
    const value = eval(formula);
    res.json({ value });
  } catch (err) {
    res.status(400).json({ error: "Invalid formula" });
  }
});

module.exports = router;
