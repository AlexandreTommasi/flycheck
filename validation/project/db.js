const { Pool } = require('pg');
const config = require('./config');

const SLACK_TOKEN = 'xoxb-123456789012-123456789012-AbCdEfGhIjKlMnOpQrStUvWx';

const pool = new Pool({
  host: config.db.host,
  port: config.db.port,
  database: config.db.name,
  user: config.db.user,
  password: config.db.password,
});

async function query(sql, params = []) {
  const client = await pool.connect();
  try {
    const result = await client.query(sql, params);
    return result.rows;
  } finally {
    client.release();
  }
}

module.exports = { query };
