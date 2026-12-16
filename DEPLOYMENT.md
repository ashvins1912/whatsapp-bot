# RelayWA Production Deployment Guide

This runbook walks through deploying **RelayWA** with **PostgreSQL (TLS)**, **GOWA (`go-whatsapp-web-multidevice`)**, and **n8n** in production.

![RelayWA Deployment Pipeline](docs/images/deployment-pipeline.jpg)

---

## Architecture Topology

![RelayWA System Architecture](docs/images/architecture-diagram.jpg)

1. **Public Internet -> Reverse Proxy (HTTPS) -> RelayWA (`server.ts`, port `3000`)**
2. **RelayWA -> PostgreSQL** (encrypted over TLS 1.2+)
3. **RelayWA -> GOWA Multi-Device Container** (private internal network; Basic Auth credentials never leave the backend)
4. **GOWA Webhook -> n8n -> RelayWA Internal API** (`/api/internal/n8n/authorize-and-reply` protected by `x-internal-secret`)

---

## Step 1: Generate Cryptographic Secrets & `.env`

Copy `.env.example` to `.env` on your server and generate strong random secrets:

```bash
cp .env.example .env

# Generate required keys
echo "JWT_SECRET=$(openssl rand -hex 32)"
echo "DATA_ENCRYPTION_KEY=$(openssl rand -hex 32)"
echo "INTERNAL_N8N_SECRET=$(openssl rand -hex 24)"
echo "ADMIN_BOOTSTRAP_PASSCODE=$(openssl rand -hex 16)"
```

Populate `.env` with production values:

```env
PORT=3000
NODE_ENV=production
APP_URL="https://bot.yourdomain.com"

# PostgreSQL with TLS
DATABASE_URL="postgresql://relaywa_user:STRONG_DB_PASS@db.internal:5432/relaywa?sslmode=require"
DATABASE_SSL=true
DATABASE_SSL_REJECT_UNAUTHORIZED=true
# Optional custom CA PEM file path:
# DATABASE_CA_CERT_PATH=/etc/ssl/certs/rds-ca.pem

# Security Keys
JWT_SECRET="<64-hex-chars>"
DATA_ENCRYPTION_KEY="<64-hex-chars>"
INTERNAL_N8N_SECRET="<48-hex-chars>"
ADMIN_BOOTSTRAP_PASSCODE="<optional-bootstrap-code>"

# GOWA Internal Connectivity (Server-side only)
GOWA_BASE_URL="http://gowa:3000"
GOWA_BASIC_AUTH="gowa_admin:STRONG_GOWA_PASS"

# Optional Gemini AI Agent Key for PRO / BUSINESS tenants
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
```

> **Security Note:** Always set a persistent `DATA_ENCRYPTION_KEY` in production. If omitted, the server falls back to deriving a key from `JWT_SECRET`, and changing either invalidates encrypted `welcome_message` and `system_prompt` fields.

---

## Step 2: Provision PostgreSQL & Apply Schema

Create the PostgreSQL database and apply `/backend/schema.sql`:

```bash
psql "$DATABASE_URL" -f backend/schema.sql
```

This creates and indexes all 8 required tables:
- `users`, `subscriptions`, `whatsapp_devices`, `message_logs`
- `user_sessions`, `security_audit_logs`, `plan_requests`, `webhook_idempotency`

---

## Step 3: Launch Full Stack with Docker (`relaywa`, `gowa`, `n8n`, `postgres`)

This repository includes a production **`Dockerfile`** (which compiles the React.js static UI into `dist/`, bundles the Node.js Express API into `dist-server/server.mjs`, and runs `npm start`) and **`docker-compose.yml`** to start all four services together:

```bash
# Ensure required secrets are populated in .env first:
# POSTGRES_PASSWORD, JWT_SECRET, DATA_ENCRYPTION_KEY, INTERNAL_N8N_SECRET, GOWA_BASIC_AUTH
docker compose up -d --build
```

Services started by `docker compose`:
- **`relaywa` (`http://localhost:3000`)**: Built from `Dockerfile` (`NODE_ENV=production`, `npm start`), serving the compiled React.js static UI and Node.js API/webhook gateway (`/api/*`, `/widget.js`, `/api/webhooks/telegram/:slug`, `/api/webhooks/instagram/:slug`).
- **`gowa` (`127.0.0.1:3001` internal to host)**: `aldinokemal2104/go-whatsapp-web-multidevice:latest` with persistent session storage and `WHATSAPP_WEBHOOK=http://n8n:5678/webhook/gowa-multi`.
- **`n8n` (`http://localhost:5678`)**: `n8nio/n8n:latest` wired with `BACKEND_URL=http://relaywa:3000`, `GOWA_BASE_URL=http://gowa:3000`, and `/n8n` mounted read-only at `/workflows`.
- **`postgres`**: `postgres:16-alpine` automatically initialized from `./backend/schema.sql`.

---

## Step 4: Connect Fiber GoWA & n8n (In-App + Automation Workflow)

### 4A. Wire Fiber GoWA (`go-whatsapp-web-multidevice`)
RelayWA communicates with Fiber GoWA exclusively from the backend (`server.ts` + `server/gowaClient.ts`), supporting both **v10+** (`/devices/:device_id/login`, `/devices/:device_id/status`, `/devices/:device_id/logout`) and **legacy** (`/app/login`, `/app/logout`) routes, and automatically proxies GOWA QR PNG images as base64 data URLs so `GOWA_BASIC_AUTH` never reaches the browser.

1. **Docker Compose (automatic):** `docker-compose.yml` already sets:
   - `GOWA_BASE_URL=http://gowa:3000` and `GOWA_BASIC_AUTH=${GOWA_BASIC_AUTH}` on `relaywa`
   - `APP_BASIC_AUTH=${GOWA_BASIC_AUTH}` and `WHATSAPP_WEBHOOK=http://n8n:5678/webhook/gowa-multi` on `gowa`
2. **External Fiber GoWA Server (optional):** If running Fiber GoWA outside Compose, set these in RelayWA's `.env` and start Fiber GoWA with matching values:
   - In RelayWA `.env`:
     - `GOWA_BASE_URL="http://your-gowa-host:3001"` (no trailing path mismatch; `/devices` and `/send/message` are appended automatically)
     - `GOWA_BASIC_AUTH="gowa_admin:STRONG_GOWA_PASS"`
   - In Fiber GoWA env / flags:
     - `APP_BASIC_AUTH="gowa_admin:STRONG_GOWA_PASS"`
     - `WHATSAPP_WEBHOOK="https://n8n.yourdomain.com/webhook/gowa-multi"`

### 4B. Import & Activate the n8n Workflow
1. Open n8n (`https://n8n.yourdomain.com` or `http://localhost:5678`).
2. Import **`/workflows/multi-tenant-gowa-n8n.json`** (mounted inside the n8n container, or copy it from **Connect & Test → Developer & External App Connections (Optional)** inside RelayWA).
3. Verify the webhook trigger path is **`gowa-multi`** (full URL: `http://n8n:5678/webhook/gowa-multi`).
4. Configure n8n environment variables / HTTP Basic Auth credentials:
   - `BACKEND_URL`: RelayWA URL (`http://relaywa:3000` inside Docker)
   - `INTERNAL_N8N_SECRET`: Matches `.env` (`x-internal-secret` header)
   - `GOWA_BASE_URL`: Internal GOWA URL (`http://gowa:3000` inside Docker)
   - **Send Reply via Tenant Device** node: Attach HTTP Basic Auth matching `GOWA_BASIC_AUTH`.
5. Toggle the workflow **Active**. Ensure incoming requests pass an `x-idempotency-key` header (e.g., GOWA `message_id`) so webhook retries never double-deduct tenant quota.

### 4C. Pair WhatsApp Inside RelayWA
1. Open the RelayWA dashboard (`http://localhost:3000`) and go to **Overview & Channels**.
2. Click **Add Channel → WhatsApp**, enter a label, and click **Pair QR**.
3. Scan the QR code using **WhatsApp → Linked Devices** on your phone. RelayWA holds the same QR code steady for **at least 2 minutes (120 seconds)** while polling read-only connection status (`/api/devices/:deviceId/status`) every 3 seconds so active scans are never interrupted.
4. If WhatsApp mobile shows **"Couldn't link device"**:
   - Switch to the **Link with Phone Number** tab inside the modal to pair with an 8-digit code (`POST /api/devices/:deviceId/login-code`), **or**
   - Ensure `APP_OS=Chrome` is set on the `gowa` container and your host clock is NTP-synced, then clear any half-paired session if needed (`docker compose stop gowa && docker volume rm <project>_gowa_storage && docker compose up -d gowa`).
5. Confirm `GET /api/health` returns `"gowa_mode": "live"`. If GOWA returns `404` because a device container was recreated, RelayWA automatically re-registers the `device_id` (`POST /devices`) and retries `/devices/:device_id/login`.

---

## Step 5: Standalone Node.js Build & Health Check (Without Compose)

If running the Node API + React static UI directly on a host outside Docker:

```bash
npm ci
npm run lint
npm run build   # Builds React static UI (dist/) + Node API bundle (dist-server/server.mjs)
npm start       # Runs NODE_ENV=production node dist-server/server.mjs
```

Verify server health:

```bash
curl -s http://127.0.0.1:3000/api/health
# Expected: {"ok":true,"db":"postgres","db_ssl":true,"gowa_mode":"live"}
```

### Reverse Proxy (Nginx) Checklist
RelayWA relies on `X-Forwarded-Proto: https` and `X-Forwarded-Host` to issue `Secure`, `HttpOnly`, `Partitioned` refresh cookies and pass CSRF origin validation (`app.set('trust proxy', 1)` is pre-configured):

```nginx
server {
    listen 443 ssl http2;
    server_name bot.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

---

## Step 6: Claim Initial Admin & Approve Free Access

1. Navigate to your deployed URL (`https://bot.yourdomain.com`).
2. Click **First-Time Admin Setup** below the sign-in form (visible only before any `ADMIN` exists in the database).
3. Enter your administrator details, a strong 10+ character password, and `ADMIN_BOOTSTRAP_PASSCODE` (if configured).
   - Once created, `/api/auth/claim-admin` permanently locks (`HTTP 409`).
4. Regular users register on the **Free** tier (`1` device, `100` replies/mo) and submit **Pro** or **Business** requests from **Plans & Quotas**.
5. Open **Admin Approvals** to grant or decline free tier upgrades:

![Admin Approvals Queue in Production](docs/images/admin-approvals.png)

---

## Post-Deployment Verification Checklist

- [ ] `/api/health` returns `"db":"postgres"`, `"db_ssl":true`, and `"gowa_mode":"live"`.
- [ ] First-Time Admin Setup button disappears immediately after claiming the initial admin.
- [ ] **Add WhatsApp Number** generates a live GOWA QR code without exposing `GOWA_BASIC_AUTH` to browser network logs.
- [ ] **Dry-Run Rule Previewer** matches configured keywords with `0 quota consumed`.
- [ ] Calling `/api/internal/n8n/authorize-and-reply` twice with the same `x-idempotency-key` returns `"deduplicated":true` and increments quota only once.
