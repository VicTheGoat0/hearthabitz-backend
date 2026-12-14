const express = require("express");
const router = express.Router();
const pool = require("../db");
const Joi = require("joi");


const { authenticateToken } = require("../middleware/auth");

const payloadSchema = Joi.object({
  loginTimestamp: Joi.string().isoDate().required(),
  objects: Joi.array().required().max(500),
}).unknown(true);

function validateJsonGuardrails(value, options = {}) {
  const {
    maxDepth = 12,
    maxKeysPerObject = 200,
    maxArrayLength = 1000,
    maxStringLength = 5000,
    maxTotalNodes = 20000,
  } = options;

  let nodes = 0;

  const walk = (v, depth) => {
    nodes += 1;
    if (nodes > maxTotalNodes) {
      return { ok: false, reason: "Payload too large/complex" };
    }
    if (depth > maxDepth) {
      return { ok: false, reason: "Payload nested too deeply" };
    }
    if (v == null) return { ok: true };

    if (typeof v === "string") {
      if (v.length > maxStringLength) {
        return { ok: false, reason: "Payload contains an overly long string" };
      }
      return { ok: true };
    }
    if (typeof v === "number" || typeof v === "boolean") return { ok: true };

    if (Array.isArray(v)) {
      if (v.length > maxArrayLength) {
        return { ok: false, reason: "Payload contains an overly long array" };
      }
      for (const item of v) {
        const res = walk(item, depth + 1);
        if (!res.ok) return res;
      }
      return { ok: true };
    }

    if (typeof v === "object") {
      const keys = Object.keys(v);
      if (keys.length > maxKeysPerObject) {
        return { ok: false, reason: "Payload contains an object with too many keys" };
      }
      for (const k of keys) {
        const res = walk(v[k], depth + 1);
        if (!res.ok) return res;
      }
      return { ok: true };
    }

    return { ok: false, reason: "Payload contains an unsupported value type" };
  };

  return walk(value, 0);
}

router.post("/data", authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    const { payload } = req.body;
    // Note: username might still be in body, but we should use the authenticated user's ID or username.
    // However, the DB schema `user_data` uses `username` column, not `user_id`.
    // We should fetch the username from `req.userId` to be secure, OR blindly trust the token allows writing specific data.
    // Better: Fetch username from ID.

    // Validate request body
    if (!payload || !payload.loginTimestamp) {
      client.release();
      return res.status(400).json({
        message: "Missing required fields",
        errorCode: "BAD_REQUEST"
      });
    }

    const schemaResult = payloadSchema.validate(payload);
    if (schemaResult.error) {
      client.release();
      return res.status(400).json({
        message: "Invalid payload",
        errorCode: "INVALID_PAYLOAD",
      });
    }

    const guard = validateJsonGuardrails(payload);
    if (!guard.ok) {
      client.release();
      return res.status(400).json({
        message: guard.reason,
        errorCode: "INVALID_PAYLOAD",
      });
    }

    // 1. Get username from authenticated ID (secure source of truth)
    const userResult = await client.query(
      "SELECT username FROM users WHERE id=$1",
      [req.userId]
    );

    if (userResult.rows.length === 0) {
      client.release();
      return res.status(401).json({
        message: "User not found",
        errorCode: "USER_NOT_FOUND"
      });
    }
    // Note: We use req.userId directly for health_data insert now.

    // 2. Convert timestamp properly and extract date_key
    const loginTimestamp = new Date(payload.loginTimestamp);
    if (Number.isNaN(loginTimestamp.getTime())) {
      client.release();
      return res.status(400).json({
        message: "Invalid loginTimestamp",
        errorCode: "INVALID_PAYLOAD",
      });
    }
    // Format YYYY-MM-DD for date_key (uses UTC to be safe, or server local time)
    // Using ISO string substring is strict YYYY-MM-DD (UTC)
    const dateKey = loginTimestamp.toISOString().split('T')[0];

    // 3. Save payload as JSONB into 'health_data' (Upsert: One Row Per Day)
    await client.query(
      `
      INSERT INTO health_data (user_id, submitted_at, payload, date_key)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (user_id, date_key)
      DO UPDATE SET
        payload = EXCLUDED.payload,
        submitted_at = EXCLUDED.submitted_at;
      `,
      [req.userId, loginTimestamp, payload, dateKey]
    );

    client.release();

    return res.status(200).json({
      message: "Data saved successfully",
      errorCode: null
    });

  } catch (error) {
    console.error("Error saving data:", error);
    client.release();

    return res.status(500).json({
      message: "Internal server error",
      errorCode: "SERVER_ERROR"
    });
  }
});

module.exports = router;
