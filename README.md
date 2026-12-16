# RelayWA — Multi-Tenant WhatsApp Bot SaaS

RelayWA is a multi-tenant WhatsApp automation platform built with **React (Vite + TypeScript + Tailwind CSS)**, **Node.js / Express**, **PostgreSQL** (with embedded `node:sqlite` fallback for zero-config preview), **GOWA (`go-whatsapp-web-multidevice`)**, and **n8n**.

Every workspace tenant pairs their own WhatsApp account inside the web dashboard via QR code, configures keyword auto-replies and AI fallback prompts, and enforces strict monthly outbound limits atomically on every webhook event.

![RelayWA System Architecture](docs/images/architecture-diagram.jpg)

---

## Live Workspace Overview

![RelayWA Workspace Dashboard](docs/images/dashboard-overview.png)

### Key Features
- **Multi-Tenant GOWA Device Proxy:** Register devices (`POST /api/devices/create`), hold QR codes steady for at least 2 minutes with silent 3-second status checks (`GET /api/devices/:deviceId/qr` + `/status`), support 8-digit phone pairing codes, toggle automation per number, and disconnect cleanly while keeping `GOWA_BASIC_AUTH` strictly on the backend.
- **Atomic Quota Enforcement (`consumeMessageQuota`):** Single-transaction SQL `UPDATE ... WHERE messages_used_this_cycle < monthly_message_limit` guarantees concurrent webhook bursts never bypass tenant quotas, automatically rolls 30-day cycles, and skips charging Free-tier unmatched messages (`NO_MATCHING_RULE`).
- **Webhook Idempotency:** Deduplicates retries via `webhook_idempotency` (`x-idempotency-key` / `message_id` header/payload).
- **Admin-Approved Free Access Workflow:** Users start on `FREE` and request `PRO` or `BUSINESS` access for free without payment checkout; workspace administrators review, approve, or decline requests from the **Admin Approvals** console.

---

## Subscription Tiers & Limits

| Tier | Max WhatsApp Devices | Monthly Outbound Replies | Features | Provisioning |
| :--- | :---: | :---: | :--- | :--- |
| **Free (`FREE`)** | `1` | `100` / month | Keyword auto-replies, live QR pairing, audit logs | Instant (Default) |
| **Pro (`PRO`)** | `2` | `2,500` / month | Keyword rules + AI Agent + Custom Welcome Message | Admin-Approved Free |
| **Business (`BUSINESS`)** | `5` | `15,000` / month | All features + Webhook forwarding + Priority rate limit | Admin-Approved Free |

![Plans and Admin-Approved Free Access Modal](docs/images/plans-access-request.png)

---

## Built-In User & Admin Tools

### 1. Quick-Start Presets & Zero-Quota Dry-Run Previewer
Configure bots in one click with **Customer Support FAQ**, **E-Commerce Orders**, or **Appointment Booking** templates, then test sample customer WhatsApp messages in real time inside the **Bot Configuration Drawer** without consuming monthly quota.

![Bot Configuration Drawer with Presets and Dry-Run Previewer](docs/images/bot-presets-dryrun.png)

### 2. Admin Approvals & Tenant Directory
When no administrator exists, **First-Time Admin Setup** (`POST /api/auth/claim-admin`) provisions the initial `ADMIN` account and permanently locks bootstrap setup. Admins can approve/decline access requests and monitor quota consumption across all tenants.

![RelayWA Admin Approvals Queue and Tenant Directory](docs/images/admin-approvals.png)

### 3. Additional Operator Utilities
- **Formula-Safe Audit Export:** **Export CSV** in Quota & Reply Audit Logs sanitizes spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
- **n8n cURL & Workflow Generator:** Copy/download `/n8n/multi-tenant-gowa-n8n.json` or copy an idempotent `curl` test command directly from the **n8n Automation** tab.
- **Security & Active Sessions View:** Inspect active sessions, revoke other sessions globally, and review encrypted field posture and account lockouts.

---

## Security Architecture

- **Authentication & Passwords:** `scrypt` (`N=16384, r=8, p=1`) password hashing with 10+ character complexity rules, constant-time dummy verification on unknown emails, 5-attempt / 15-minute account lockout, and sliding IP rate limiting.
- **Sessions & Cookies:** 15-minute `HS256` JWT access tokens verified server-side via `jti` against `user_sessions`, paired with rotating `HttpOnly` refresh cookies (`SameSite=Strict` locally, `SameSite=None; Secure; Partitioned` over HTTPS) and automatic token-reuse revocation.
- **Encryption & Transport:** `AES-256-GCM` (`enc:v1`) field encryption on `welcome_message` and `system_prompt`, TLS 1.2+ enforcement for remote PostgreSQL connections, strict `Cache-Control: no-store` on API routes, and timing-safe secret verification (`x-internal-secret`).

---

## Quick Start (Docker — Full Stack)

Start **PostgreSQL**, **GOWA**, **n8n**, and **RelayWA** (Node.js API service + compiled React.js static UI via `npm start`):

```bash
cp .env.example .env
# Populate POSTGRES_PASSWORD, JWT_SECRET, DATA_ENCRYPTION_KEY, INTERNAL_N8N_SECRET, GOWA_BASIC_AUTH
docker compose up -d --build
```

- **RelayWA Dashboard & API:** `http://localhost:3000`
- **n8n Automation UI:** `http://localhost:5678`

## Quick Start (Local Development)

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
   When `DATABASE_URL` and `GOWA_BASE_URL` are left blank, the server runs automatically with embedded `node:sqlite` (`.data/relaywa.db`) and a local QR pairing sandbox.
3. **Run unit tests:**
   ```bash
   npx tsx --test src/lib/quotaRules.test.ts src/lib/securityRules.test.ts server/crypto.test.ts src/lib/botTemplates.test.ts src/lib/channelHelpers.test.ts
   ```
4. **Start the application:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

For full production setup (PostgreSQL TLS, Dockerized GOWA, n8n workflow import, and Nginx HTTPS), see **[DEPLOYMENT.md](DEPLOYMENT.md)**.

---

## Project Structure

```text
├── Dockerfile                      # Multi-stage React static UI + Node API container (npm start)
├── docker-compose.yml              # Orchestrates RelayWA, GOWA, n8n, and PostgreSQL
├── server.ts                       # Express API, omnichannel webhooks, GOWA proxy & static/Vite serving
├── server/
│   ├── db.ts                       # Dual PostgreSQL + node:sqlite atomic quota & RBAC data layer
│   └── crypto.ts                   # AES-256-GCM encryption & scrypt hashing utilities
├── backend/
│   ├── schema.sql                  # Production PostgreSQL schema (8 tables)
│   ├── quotaService.js             # Standalone atomic quota service for PostgreSQL
│   └── server.js                   # Standalone Express API server
├── n8n/
│   └── multi-tenant-gowa-n8n.json  # Importable multi-tenant n8n workflow template
├── src/
│   ├── App.tsx                     # Workspace shell & Admin/User navigation
│   ├── components/                 # Auth, Usage, Omnichannel Channels/QR/Widget, Logs, Admin, Security views
│   └── lib/                        # API client, quota rules, channel parsers, presets & security helpers
├── DEPLOYMENT.md                   # Production deployment guide
└── docs/images/                    # Architecture diagrams and verified UI screenshots
```
