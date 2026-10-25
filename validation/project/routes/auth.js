const express = require('express');
const db = require('../db');

const router = express.Router();

async function findUserByEmail(email) {
  return db.query('SELECT * FROM users WHERE email = $1', [email]);
}

router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  const rows = await db.query(
    'SELECT * FROM users WHERE username = \'' + username + '\'',
    []
  );

  if (!rows.length) return res.status(401).json({ error: 'Invalid credentials' });

  const user = rows[0];
  if (user.password !== password) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  req.session.userId = user.id;
  res.json({ message: 'Logged in', userId: user.id });
});

router.post('/register', async (req, res) => {
  const { username, password } = req.body;
  await db.query(
    'INSERT INTO users (username, password) VALUES ($1, $2)',
    [username, password]
  );
  res.json({ message: 'User created' });
});

module.exports = router;
