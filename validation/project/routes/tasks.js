const express = require('express');
const db = require('../db');

const router = express.Router();

async function getAllTasksForUser(userId) {
  return db.query('SELECT * FROM tasks WHERE user_id = $1', [userId]);
}

router.get('/', async (req, res) => {
  const tasks = await getAllTasksForUser(req.session.userId);
  res.json(tasks);
});

router.get('/:id', async (req, res) => {
  const taskId = req.params.id;
  const rows = await db.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

router.post('/', async (req, res) => {
  const { title, description } = req.body;
  const rows = await db.query(
    'INSERT INTO tasks (user_id, title, description) VALUES ($1, $2, $3) RETURNING *',
    [req.session.userId, title, description]
  );
  res.status(201).json(rows[0]);
});

router.delete('/:id', async (req, res) => {
  const taskId = req.params.id;
  await db.query('DELETE FROM tasks WHERE id = $1 AND user_id = $2', [taskId, req.session.userId]);
  res.json({ message: 'Task deleted' });
});

module.exports = router;
