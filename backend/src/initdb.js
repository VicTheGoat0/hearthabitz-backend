const pool = require("./db.js");

async function initializeTables() {
  try {
    // USERS TABLE
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL
      );
    `);

    // MFA SESSIONS TABLE
    await pool.query(`
      CREATE TABLE IF NOT EXISTS mfa_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        token TEXT NOT NULL,
        expires_at TIMESTAMP NOT NULL
      );
    `);

    // MFA SECRETS TABLE
    await pool.query(`
      CREATE TABLE IF NOT EXISTS mfa_secrets (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        secret_base32 TEXT NOT NULL
      );
    `);

    // USER SESSIONS TABLE - Update to include expires_at if not exists
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        token TEXT UNIQUE NOT NULL,
        expires_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // Add expires_at column if it was missing (migration for existing dev dbs)
    try {
      await pool.query(`ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP;`);
    } catch (e) {
      // ignore if exists
    }

    // HEALTH DATA (Renamed from user_data, uses user_id FK)
    await pool.query(`CREATE TABLE IF NOT EXISTS health_data (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      submitted_at TIMESTAMP NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );`);

    // LOGIN ATTEMPTS (for lockout/abuse detection)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS login_attempts (
        id SERIAL PRIMARY KEY,
        username TEXT,
        ip TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // AUDIT LOGS (security events)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        event TEXT NOT NULL,
        user_id INTEGER REFERENCES users(id),
        ip TEXT,
        request_id TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // INDEXES for performance
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_sessions_token ON user_sessions(token);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_health_data_userid ON health_data(user_id);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_login_attempts_username ON login_attempts(username);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_login_attempts_created_at ON login_attempts(created_at);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);`);

    // MIGRATION: Add date_key for "One Row Per Day" logic
    try {
      await pool.query(`ALTER TABLE health_data ADD COLUMN IF NOT EXISTS date_key DATE;`);
      // Backfill existing
      await pool.query(`UPDATE health_data SET date_key = submitted_at::DATE WHERE date_key IS NULL;`);
      // Add unique constraint (Upsert target)
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_health_data_user_date ON health_data(user_id, date_key);`);
    } catch (e) {
      console.warn("⚠️ Migration for date_key/unique constraint failed (possibly duplicate data exists):", e.message);
    }

    // Normalize usernames to lower-case to make email logins case-insensitive.
    // If you already have conflicting accounts that differ only by case, this will fail and requires manual cleanup.
    try {
      await pool.query(`UPDATE users SET username = lower(username) WHERE username <> lower(username);`);
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique ON users (lower(username));`);
    } catch (e) {
      console.warn("⚠️ Username normalization/indexing skipped:", e?.message || e);
    }

    console.log("✅ All required tables are ready.");
  } catch (err) {
    console.error("❌ Error creating tables:", err);
    throw err;
  }
}

module.exports = initializeTables;
