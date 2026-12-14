# HeartHabitz Backend

Simple Express.js backend for HeartHabitz data sync and authentication.

For API contract and deployment instructions, see `docs/BACKEND_GUIDE.md`.

## Setup
1.  Copy `.env.example` to `.env`.
2.  Install dependencies: `npm install`.
3.  Run: `npm start`.

## Environment Variables
| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | 3000 | Server port |
| `CORS_ORIGIN` | * | Allowed origins (comma separated) |
| `LOG_REQUEST_BODY` | `false` | Set to `true` to enable payload logging (Redacted) |
| `DISABLE_RATE_LIMIT`| `0` | Set to `1` to disable rate limiting |

## Debugging Guide

### tracing with X-Request-Id
Every response includes a unique `X-Request-Id` header (UUID). This ID correlates frontend actions to backend logs.

**Steps:**
1.  **Frontend:** Identify the failed request in the client (Console or Toast). Note the ID (e.g., `42b94c0b-3c6d...`).
2.  **Backend:** Grep the server logs for this UUID.
    ```bash
    # If you're tee-ing logs to a file:
    grep "42b94c0b-3c6d" server.log
    ```
3.  **Analyze:**
    - If you see `429 Too Many Requests`, rate limiting blocked it.
    - If you see `401 Unauthorized`, check the `Authorization` header logic.
    - If you enabled `LOG_REQUEST_BODY=true`, you can see the redacted payload.

### Load Balancer Support
The backend respects an incoming `X-Request-Id` header. If your reverse proxy (NGINX, ALB) injects one, the backend will use it instead of generating a new one, ensuring end-to-end traceability.

## Local database reset (dev only)
This project stores Postgres data in `backend/.postgres` for local development.

- Reset Postgres data: `npm run db:reset`
- Tail Postgres logs: `npm run db:logs`
