const express = require('express');
const fs = require('fs');
const path = require('path');

const router = express.Router();

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

router.get('/thumbnail/:name', (req, res) => {
  const safeName = path.basename(req.params.name);
  const safePath = path.join(UPLOADS_DIR, safeName);
  if (!safePath.startsWith(UPLOADS_DIR + path.sep)) {
    return res.status(400).json({ error: 'Invalid filename' });
  }
  res.sendFile(safePath);
});

router.get('/download', (req, res) => {
  const fileName = req.query.file;
  const filePath = path.join(UPLOADS_DIR, fileName);
  fs.readFile(filePath, (err, data) => {
    if (err) return res.status(404).json({ error: 'File not found' });
    res.send(data);
  });
});

module.exports = router;
