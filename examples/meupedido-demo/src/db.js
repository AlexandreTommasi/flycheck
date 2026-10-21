const { Pool } = require("pg");

// Connection settings come from the environment
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

module.exports = pool;
