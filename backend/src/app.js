const express = require("express");
const cors = require("cors");
const app = express();

const authRoutes = require("./routes/auth");
const dataRoutes = require("./routes/data");
const pool = require("./db");

app.disable("x-powered-by");

// 1. ID & Summary Logging (Highest Priority: Trace Observability)
app.use((req, res, next) => {
  // Generate ID immediately so every possible outcome has one
  const { v4: uuidv4 } = require("uuid");
  const requestId = req.headers["x-request-id"] || uuidv4();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  // Log Request Summary (sanitized)
  const safeUrl = req.originalUrl ? req.originalUrl.split("?")[0] : req.url;
  console.log(`[${new Date().toISOString()}] [${requestId}] ${req.method} ${safeUrl}`);

  // Log Response Summary (on completion)
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    console.log(`[${new Date().toISOString()}] [${requestId}] ${req.method} ${safeUrl} ${res.statusCode} (${duration}ms)`);
  });

  next();
});

// 2. Security Headers
let helmet;
let rateLimit;
try {
  // Optional deps for local dev; install for production.
  helmet = require("helmet");
  rateLimit = require("express-rate-limit");
} catch (e) {
  // noop: keep API runnable without these deps
}

if (helmet) {
  app.use(helmet());
}

if (!process.env.NODE_ENV) {
  console.error('WARNING: NODE_ENV is not set. Defaulting to development mode.');
  console.error('Set NODE_ENV=production for production deployments.');
}

// Production environment validation
if (process.env.NODE_ENV === "production") {
  if (!process.env.CORS_ORIGIN) {
    console.error("FATAL: CORS_ORIGIN must be set in production");
    process.exit(1);
  }

  if (!helmet) {
    console.error("FATAL: helmet package is required in production");
    process.exit(1);
  }

  if (!rateLimit) {
    console.error("FATAL: express-rate-limit package is required in production");
    process.exit(1);
  }

  if (process.env.DISABLE_RATE_LIMIT === "1") {
    console.error("FATAL: Rate limiting cannot be disabled in production");
    process.exit(1);
  }

  console.log("✓ Production environment validation passed");
}

// 3. CORS
const corsOrigin = process.env.CORS_ORIGIN;
const parsedCorsOrigin = corsOrigin
  ? corsOrigin.split(",").map((s) => s.trim()).filter(Boolean)
  : false;

app.use(
  cors({
    origin: parsedCorsOrigin,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
    exposedHeaders: ["X-Request-Id"],
  })
);

// 4. Rate Limiting (DoS + brute-force mitigation)
// ID is already set, so 429 responses will include X-Request-Id.
const rateLimitDisabled = process.env.DISABLE_RATE_LIMIT === "1";
if (!rateLimitDisabled && rateLimit) {
  const windowMs = Number.parseInt(process.env.RATE_LIMIT_WINDOW_MS || "900000", 10); // 15 minutes
  const globalMax = Number.parseInt(process.env.RATE_LIMIT_GLOBAL_MAX || "300", 10);
  const authMax = Number.parseInt(process.env.RATE_LIMIT_AUTH_MAX || "30", 10);

  const globalLimiter = rateLimit({
    windowMs,
    max: globalMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again later.", errorCode: "RATE_LIMIT_EXCEEDED" },
  });

  const authLimiter = rateLimit({
    windowMs,
    max: authMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many auth attempts, please try again later.", errorCode: "RATE_LIMIT_EXCEEDED" },
  });

  app.use("/api", globalLimiter);
  app.use("/api/login", authLimiter);
  app.use("/api/register", authLimiter);
  app.use("/api/mfa/verify", authLimiter);
}

// 5. Body Parsing
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || "2mb" }));

// 6. Payload Logging (Opt-In, Redacted)
// Runs after parsing. If body exists, we logs it.
app.use((req, res, next) => {
  // Default to ON in non-production (useful for local debugging), OFF in production unless explicitly enabled.
  const isProd = process.env.NODE_ENV === "production";
  const shouldLogBody = isProd
    ? process.env.LOG_REQUEST_BODY === "true"
    : process.env.LOG_REQUEST_BODY !== "false";

  if (shouldLogBody && req.body && Object.keys(req.body).length > 0) {
    const redact = (obj) => {
      if (!obj || typeof obj !== "object") return obj;
      const copy = Array.isArray(obj) ? [...obj] : { ...obj };
      for (const key in copy) {
        if (/password|token|auth|secret|notes|description|history/i.test(key)) {
          copy[key] = "[REDACTED]";
        } else if (typeof copy[key] === "object") {
          copy[key] = redact(copy[key]);
        }
      }
      return copy;
    };

    const MAX_LOG_BODY_SIZE = 1024 * 5; // 5KB
    const getLoggableBody = (body) => {
      // Redact FIRST to ensure secrets are never in the truncated string
      const redacted = redact(body);
      const str = JSON.stringify(redacted, null, 2);
      if (str.length > MAX_LOG_BODY_SIZE) {
        return str.substring(0, MAX_LOG_BODY_SIZE) + ` ... [TRUNCATED ${str.length - MAX_LOG_BODY_SIZE} chars]`;
      }
      return str;
    };

    // Use the ID generated in step 1
    console.log(`Payload [${req.requestId}]:`, getLoggableBody(req.body));
  }
  next();
});

// Routes
app.use("/api", authRoutes);
app.use("/api", dataRoutes);

const cleanupExpiredSessions = async () => {
  try {
    await pool.query("DELETE FROM user_sessions WHERE expires_at IS NOT NULL AND expires_at < NOW()");
    await pool.query("DELETE FROM mfa_sessions WHERE expires_at < NOW()");
    await pool.query("DELETE FROM login_attempts WHERE created_at < NOW() - INTERVAL '15 minutes'");
    await pool.query("DELETE FROM audit_logs WHERE created_at < NOW() - INTERVAL '90 days'");
  } catch (err) {
    console.warn("Session cleanup failed:", err?.message || err);
  }
};

// Run cleanup hourly to avoid unbounded growth of auth tables.
setInterval(cleanupExpiredSessions, 60 * 60 * 1000);

module.exports = app;
