const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/profile', async (req, res) => {
  const rows = await db.query(
    'SELECT id, username, email, created_at FROM users WHERE id = $1',
    [req.session.userId]
  );
  if (!rows.length) return res.status(404).json({ error: 'User not found' });
  res.json(rows[0]);
});

router.get('/me', async (req, res) => {
  const rows = await db.query('SELECT * FROM users WHERE id = $1', [req.session.userId]);
  if (!rows.length) return res.status(404).json({ error: 'User not found' });
  const user = rows[0];
  res.json(user);
});

module.exports = router;
