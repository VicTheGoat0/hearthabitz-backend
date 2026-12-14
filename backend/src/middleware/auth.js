const pool = require("../db");

const authenticateToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
        return res.status(401).json({ error: 'Token required', errorCode: "MISSING_TOKEN" });
    }

    try {
        req.token = token;
        // Check against user_sessions table
        const result = await pool.query(
            'SELECT user_id, created_at, expires_at FROM user_sessions WHERE token = $1',
            [token]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'Invalid token', errorCode: "INVALID_TOKEN" });
        }

        const session = result.rows[0];

        // Prefer expires_at if present, otherwise fallback to 30 days from created_at.
        const expiresAt = session.expires_at
            ? new Date(session.expires_at)
            : new Date(new Date(session.created_at).getTime() + 30 * 24 * 60 * 60 * 1000);

        if (new Date() > expiresAt) {
            return res.status(401).json({ error: 'Token expired', errorCode: "TOKEN_EXPIRED" });
        }

        // Attach user_id to request
        req.userId = session.user_id;
        next();
    } catch (err) {
        console.error('Token validation error:', err);
        return res.status(500).json({ error: 'Server error', errorCode: "SERVER_ERROR" });
    }
};

module.exports = { authenticateToken };
