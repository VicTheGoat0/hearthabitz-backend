const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "postgres",
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || "hearthabitz",
  port: Number.parseInt(process.env.DB_PORT || "5432", 10),
  max: Number.parseInt(process.env.DB_POOL_MAX || "20", 10),
  idleTimeoutMillis: Number.parseInt(process.env.DB_POOL_IDLE_MS || "30000", 10),
  connectionTimeoutMillis: Number.parseInt(process.env.DB_POOL_CONN_MS || "2000", 10),
});

// Test connection once on startup
pool.connect()
  .then(() => console.log("✅ PostgreSQL Connected Successfully"))
  .catch(err => console.error("❌ PostgreSQL Connection Failed:", err));

module.exports = pool;
