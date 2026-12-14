const express = require("express");
const router = express.Router();
const bcrypt = require("bcryptjs");
const speakeasy = require("speakeasy");
const crypto = require("crypto");
const { v4: uuidv4 } = require("uuid");
const pool = require("../db");
const Joi = require("joi");
const { authenticateToken } = require("../middleware/auth");

const LOGIN_WINDOW_MINUTES = 15;
const MAX_ATTEMPTS_PER_USER = 5;
const MAX_ATTEMPTS_PER_IP = 10;

const getClientIp = (req) => {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip;
};

const audit = (event, meta = {}) => {
  const payload = { ts: new Date().toISOString(), ...meta };
  console.log(`[AUDIT] ${event}`, payload);

  const userId = meta.userId ?? null;
  const ip = meta.ip ?? null;
  const requestId = meta.requestId ?? null;
  pool
    .query(
      "INSERT INTO audit_logs (event, user_id, ip, request_id) VALUES ($1, $2, $3, $4)",
      [event, userId, ip, requestId]
    )
    .catch((err) => {
      console.warn("[AUDIT] Failed to persist audit log:", err?.message || err);
    });
};

const recordFailedAttempt = async (username, ip) => {
  await pool.query("INSERT INTO login_attempts (username, ip) VALUES ($1, $2)", [username, ip]);
};

const clearLoginAttempts = async (username, ip) => {
  await pool.query("DELETE FROM login_attempts WHERE username = $1 OR ip = $2", [username, ip]);
};

const isLockedOut = async (username, ip) => {
  const windowExpr = `NOW() - INTERVAL '${LOGIN_WINDOW_MINUTES} minutes'`;
  const userResult = await pool.query(
    `SELECT COUNT(*)::int AS count FROM login_attempts WHERE username = $1 AND created_at > ${windowExpr}`,
    [username]
  );
  const ipResult = await pool.query(
    `SELECT COUNT(*)::int AS count FROM login_attempts WHERE ip = $1 AND created_at > ${windowExpr}`,
    [ip]
  );

  const userCount = userResult.rows[0]?.count || 0;
  const ipCount = ipResult.rows[0]?.count || 0;

  return userCount >= MAX_ATTEMPTS_PER_USER || ipCount >= MAX_ATTEMPTS_PER_IP;
};

router.post("/register", async (req, res) => {
  try {
    const { username, password } = req.body;
    const normalizedUsername = typeof username === "string" ? username.trim().toLowerCase() : username;
    const ip = getClientIp(req);
    const requestId = req.requestId;

    // 1. Validate email format
    const schema = Joi.object({
      username: Joi.string().email().required(),
      password: Joi.string().min(6).required()
    });

    const { error } = schema.validate({ username: normalizedUsername, password });
    if (error) {
      audit("register.invalid_input", { username: normalizedUsername, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "Invalid email format",
        errorCode: "INVALID_EMAIL",
        requiresMfa: false,
        mfaSetupRequired: false,
        mfaSessionToken: null,
        otpAuthUri: null,
        manualEntryKey: null
      });
    }

    // 2. Check if username exists
    const userCheck = await pool.query(
      "SELECT id FROM users WHERE username = $1",
      [normalizedUsername]
    );

    if (userCheck.rows.length > 0) {
      audit("register.username_exists", { username: normalizedUsername, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "Username already exists",
        errorCode: "USERNAME_EXISTS",
        requiresMfa: false,
        mfaSetupRequired: false,
        mfaSessionToken: null,
        otpAuthUri: null,
        manualEntryKey: null
      });
    }

    // 3. Hash password
    const hashedPassword = await bcrypt.hash(password, 12);

    // 4. Create user
    const newUser = await pool.query(
      `INSERT INTO users (username, password_hash)
       VALUES ($1, $2) RETURNING id`,
      [normalizedUsername, hashedPassword]
    );

    const userId = newUser.rows[0].id;

    // 5. Generate MFA secret
    const secret = speakeasy.generateSecret({
      name: `Roohi:${normalizedUsername}`
    });

    // 6. Store MFA secret in DB (IMPORTANT)
    await pool.query(
      `INSERT INTO mfa_secrets (user_id, secret_base32)
       VALUES ($1, $2)`,
      [userId, secret.base32]
    );

    // 7. Generate MFA session token (valid 10 mins)
    const mfaSessionToken = uuidv4();

    await pool.query(
      `INSERT INTO mfa_sessions (user_id, token, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [userId, mfaSessionToken]
    );

    // 8. Format OTP Auth URL
    const otpAuthUri = secret.otpauth_url;

    // 9. Return response
    audit("register.created", { userId, username: normalizedUsername, ip, requestId });
    return res.status(200).json({
      token: null,
      message: "Account created. Please set up MFA.",
      errorCode: null,
      requiresMfa: false,
      mfaSetupRequired: true,
      mfaSessionToken,
      otpAuthUri,
      manualEntryKey: secret.base32
    });

  } catch (error) {
    console.error("REGISTER ERROR:", error);
    audit("register.error", {
      username: typeof req?.body?.username === "string" ? req.body.username.trim().toLowerCase() : req?.body?.username,
      ip: getClientIp(req),
      requestId: req.requestId,
    });
    return res.status(500).json({
      message: "Server error",
      errorCode: "SERVER_ERROR"
    });
  }
});

// Loging Endpoint
router.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    const normalizedUsername = typeof username === "string" ? username.trim().toLowerCase() : username;
    const ip = getClientIp(req);
    const requestId = req.requestId;

    // Validate input
    if (!normalizedUsername || !password) {
      audit("login.missing_params", { username: normalizedUsername, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "Invalid username or password",
        errorCode: "INVALID_CREDENTIALS",
        requiresMfa: false,
        mfaSetupRequired: false,
        mfaSessionToken: null,
        otpAuthUri: null,
        manualEntryKey: null
      });
    }

    if (await isLockedOut(normalizedUsername, ip)) {
      audit("login.locked_out", { username: normalizedUsername, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "Invalid username or password",
        errorCode: "INVALID_CREDENTIALS",
        requiresMfa: false,
        mfaSetupRequired: false,
        mfaSessionToken: null,
        otpAuthUri: null,
        manualEntryKey: null
      });
    }

    // 1. Look up user by username
    const userQuery = await pool.query(
      "SELECT id, password_hash FROM users WHERE username = $1",
      [normalizedUsername]
    );

    // SECURITY: Do not reveal whether user exists
    if (userQuery.rows.length === 0) {
      await recordFailedAttempt(normalizedUsername, ip);
      audit("login.invalid_credentials", { username: normalizedUsername, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "Invalid username or password",
        errorCode: "INVALID_CREDENTIALS",
        requiresMfa: false,
        mfaSetupRequired: false,
        mfaSessionToken: null,
        otpAuthUri: null,
        manualEntryKey: null
      });
    }

    const user = userQuery.rows[0];

    // 2. Compare password hash
    const passwordMatch = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatch) {
      await recordFailedAttempt(normalizedUsername, ip);
      audit("login.invalid_credentials", { username: normalizedUsername, userId: user.id, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "Invalid username or password",
        errorCode: "INVALID_CREDENTIALS",
        requiresMfa: false,
        mfaSetupRequired: false,
        mfaSessionToken: null,
        otpAuthUri: null,
        manualEntryKey: null
      });
    }

    // 3. Valid credentials → Generate a temporary MFA session token
    const mfaSessionToken = uuidv4();

    await pool.query(
      `INSERT INTO mfa_sessions (user_id, token, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [user.id, mfaSessionToken]
    );

    await clearLoginAttempts(normalizedUsername, ip);
    audit("login.mfa_session_created", { username: normalizedUsername, userId: user.id, ip, requestId });
    // 4. Return MFA required response
    return res.status(200).json({
      token: null,
      message: "MFA verification required",
      errorCode: null,
      requiresMfa: true,
      mfaSetupRequired: false,
      mfaSessionToken,
      otpAuthUri: null,
      manualEntryKey: null
    });

  } catch (err) {
    console.error("LOGIN ERROR:", err);
    audit("login.error", {
      username: typeof req?.body?.username === "string" ? req.body.username.trim().toLowerCase() : req?.body?.username,
      ip: getClientIp(req),
      requestId: req.requestId,
    });
    return res.status(500).json({
      message: "Server error",
      errorCode: "SERVER_ERROR"
    });
  }
});

router.post("/mfa/verify", async (req, res) => {
  const client = await pool.connect();

  try {
    const { username, mfaSessionToken } = req.body;
    const normalizedUsername = typeof username === "string" ? username.trim().toLowerCase() : username;
    const otpCode = req.body.otpCode ?? req.body.code;
    const ip = getClientIp(req);
    const requestId = req.requestId;

    if (!normalizedUsername || !mfaSessionToken || !otpCode) {
      client.release();
      audit("mfa_verify.missing_params", { username: normalizedUsername, ip, requestId });
      return res.status(400).json({
        token: null,
        message: "Missing parameters",
        errorCode: "BAD_REQUEST"
      });
    }

    // 1. Get user first (needed for user_id)
    const userResult = await client.query(
      "SELECT id FROM users WHERE username=$1",
      [normalizedUsername]
    );

    if (userResult.rows.length === 0) {
      client.release();
      audit("mfa_verify.user_not_found", { username: normalizedUsername, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "User not found",
        errorCode: "USER_NOT_FOUND"
      });
    }
    const userId = userResult.rows[0].id;

    // 2. Validate MFA session token using user_id
    const mfaResult = await client.query(
      "SELECT * FROM mfa_sessions WHERE user_id=$1 AND token=$2",
      [userId, mfaSessionToken]
    );

    if (mfaResult.rows.length === 0) {
      client.release();
      audit("mfa_verify.session_not_found", { username: normalizedUsername, userId, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "MFA session expired. Please log in again.",
        errorCode: "EXPIRED_MFA_SESSION"
      });
    }

    const session = mfaResult.rows[0];

    // Check expiration
    if (new Date(session.expires_at) < new Date()) {
      await client.query("DELETE FROM mfa_sessions WHERE id=$1", [session.id]);
      client.release();

      audit("mfa_verify.session_expired", { username: normalizedUsername, userId, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "MFA session expired. Please log in again.",
        errorCode: "EXPIRED_MFA_SESSION"
      });
    }

    // 3. Get user's MFA secret from mfa_secrets table
    const secretResult = await client.query(
      "SELECT secret_base32 FROM mfa_secrets WHERE user_id=$1",
      [userId]
    );

    if (secretResult.rows.length === 0) {
      client.release();
      audit("mfa_verify.not_configured", { username: normalizedUsername, userId, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "MFA not configured",
        errorCode: "MFA_NOT_CONFIGURED"
      });
    }

    const mfaSecret = secretResult.rows[0].secret_base32;

    // 4. Verify OTP code
    const verified = speakeasy.totp.verify({
      secret: mfaSecret,
      encoding: "base32",
      token: otpCode,
      window: 1
    });

    if (!verified) {
      client.release();
      audit("mfa_verify.invalid_code", { username: normalizedUsername, userId, ip, requestId });
      return res.status(200).json({
        token: null,
        message: "Invalid verification code",
        errorCode: "INVALID_MFA_CODE"
      });
    }

    // 5. Generate long-lived session token
    const sessionToken = "session_" + (crypto.randomUUID ? crypto.randomUUID() : uuidv4());
    // 30 days expiration
    const expiration = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await client.query(
      "INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, $3)",
      [userId, sessionToken, expiration]
    );

    // 6. Delete MFA temp session
    await client.query("DELETE FROM mfa_sessions WHERE id=$1", [session.id]);

    client.release();

    audit("mfa_verify.success", { username: normalizedUsername, userId, ip, requestId });
    return res.status(200).json({
      token: sessionToken,
      message: "Authentication successful",
      errorCode: null
    });

  } catch (error) {
    console.error("MFA verify error:", error);

    client.release();

    audit("mfa_verify.error", {
      username: typeof req?.body?.username === "string" ? req.body.username.trim().toLowerCase() : req?.body?.username,
      ip: getClientIp(req),
      requestId: req.requestId,
    });
    return res.status(500).json({
      token: null,
      message: "Internal server error",
      errorCode: "SERVER_ERROR"
    });
  }
});

router.post("/logout", authenticateToken, async (req, res) => {
  try {
    await pool.query("DELETE FROM user_sessions WHERE token = $1", [req.token]);
    audit("logout.success", { userId: req.userId, ip: getClientIp(req), requestId: req.requestId });
    return res.status(200).json({ message: "Logged out successfully", errorCode: null });
  } catch (error) {
    console.error("LOGOUT ERROR:", error);
    audit("logout.error", { userId: req.userId, ip: getClientIp(req), requestId: req.requestId });
    return res.status(500).json({ message: "Server error", errorCode: "SERVER_ERROR" });
  }
});



module.exports = router;
