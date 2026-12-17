# Local Docker Compose startup and recovery

## Fresh installation

Install Docker Desktop/Engine, Compose v2 and Python 3. From the cloned repository on `feature/render-microservices-monorepo`:

```bash
python3 scripts/setup-local.py
docker compose config --quiet
docker compose up -d --build
docker compose ps
curl -fsS http://localhost:3000/api/health
bash scripts/local-integration-check.sh
```

The initializer creates a private .env with independent high-entropy secrets only when it does not already exist. Do not use freshly generated credentials for an existing persistent PostgreSQL or n8n volume. Never commit .env. The normal local stack is PostgreSQL, GOWA, n8n and the combined UI/API. Speech and observability profiles are optional and disabled by default. Open http://localhost:3000 after the API is healthy.

## Upgrade existing install

Preserve .env and all volumes, run `git pull --ff-only`, then `docker compose up -d --build`. Avoid `down -v` and volume deletion. If an n8n key mismatch occurs, follow [n8n key recovery](n8n-key-recovery.md). If PostgreSQL authentication fails, restore the original database credentials. The bundled database listens on the isolated Docker network without TLS; an external database is configured separately using DATABASE_URL and TLS.

| Symptom | Diagnostic |
| --- | --- |
| UI does not load | docker compose logs --tail 80 relaywa |
| PostgreSQL unavailable | docker compose ps postgres; check original credentials and disk space |
| n8n restarting | docker compose logs --tail 80 n8n; see [webhook conflict recovery](n8n-webhook-recovery.md) and [key recovery](n8n-key-recovery.md) |
| Webhook not responding | bash scripts/local-integration-check.sh |
| Pairing not connected | Select the device in the dashboard and review GOWA status |
| Voice note not answered | Check Bot configuration, saved rules, quota and selected voice mode |

If port 3000 is already occupied, set PORT to an available host port and update APP_URL accordingly. n8n and GOWA are bound to loopback (5678 and 3001). PostgreSQL is private. Use the paired-device diagnostic with its actual slug before a live authorized test.

## Optional owner commands

The merged owner-command feature is gated by OWNER_COMMANDS_ENABLED=false by default. Set it to true in .env and recreate the API only when the paired business account should be allowed to send commands. GOWA v10.5 emits phone-originated outgoing messages even with API outgoing callbacks disabled. The verified webhook also drops API-originated echoes, non-phone JIDs, unsigned events and mismatched owner numbers. The managed workflow selects the owner endpoint only for the normalized owner marker and forwards the incoming internal secret. It never injects the secret into an untrusted request.

From the linked owner's self chat, type a command such as `remind +<authorized-test-number>` or `help`. In customer chat, use an explicit slash command such as `/remind`; the target is that chat. Test only with an authorized contact. The account's stored linked international number must match the signed sender and device JID. Customer sends and owner confirmations use normal subscription quota. A command ID is atomically claimed before effects and cannot be automatically replayed. A failed/unconfirmed customer send stays scheduled for review and is logged FAILED; verify actual delivery before manually resending. A successful provider response is not a handset receipt.

## Engineering checks

The CI local-compose job starts a fresh isolated Compose project with the default voice-disabled environment and verifies static UI, PostgreSQL readiness, tenant isolation configuration, GOWA health/authentication, n8n production workflow and unauthorized request rejection. The architecture test exercises signed customer and owner events using a disposable PostgreSQL database and synthetic GOWA. The container runtime test uses real n8n and pinned GOWA startup with synthetic outbound delivery. Live pairing and delivery must be verified on the user's own handset.
