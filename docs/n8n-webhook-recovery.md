# Recover a duplicate n8n production webhook

Symptoms include a successful workflow import followed by `There is a conflict with one of the webhooks.` during publication. The n8n license messages are informational. A preserved encryption-key warning is a separate issue; never rotate the key or reset the volume to resolve webhook registration.

## Existing local Compose installation

Update the reviewed branch, then rebuild the API and n8n together because their internal route changed. This preserves the persistent PostgreSQL, GOWA and n8n volumes.

```bash
git switch feature/render-microservices-monorepo
git pull --ff-only
docker compose stop n8n
docker compose up -d --build --force-recreate relaywa n8n
docker compose ps
docker compose logs --tail=80 n8n
curl -fsS http://localhost:5678/healthz/readiness
bash scripts/local-integration-check.sh
```

If the key-preservation warning remains, optionally run `python3 scripts/repair-n8n-key.py` after rebuilding. See [n8n key recovery](n8n-key-recovery.md). Do not run `docker compose down -v`, clear the n8n database or remove its config.

## Route migration

| Component | Production endpoint |
| --- | --- |
| GOWA signed webhook (unchanged) | http://relaywa:3000/api/webhooks/gowa/inbound |
| RelayWA internal dispatch | http://n8n:5678/webhook/relaywa-managed-gowa-inbound |
| n8n callback to API (unchanged) | /api/internal/n8n/process-and-send or /api/internal/n8n/owner-command |

A previous workflow may own POST `/webhook/gowa-inbound`. The repository's reserved, namespaced production route avoids that conflict. The API normalizes an existing configuration pointing to the exact old route to the new path before dispatch, so it never sends customer messages or the internal secret to the old route. Existing arbitrary URL paths are rejected. Keep GOWA pointed at the signed API ingress, never directly at n8n.

At startup on a changed workflow digest, n8n lists workflow IDs, unpublishes only the repository-owned workflow ID `RelayWAGowaInbound` if present, imports the replacement, publishes it and checks that the ID is active before recording the digest. It does not unpublish unrelated workflows, delete any workflow, reset settings or change credential encryption. Other workflows including those using the old route remain active. The same managed workflow ID is retained.

If another operator has deliberately claimed the new reserved route, n8n refuses publication and logs a specific diagnosis rather than reporting success or disabling that operator's workflow. Inspect the conflicting workflow in the n8n editor, resolve the route assignment with its owner, and recreate n8n. Never bulk deactivate all workflows or modify webhook SQL tables.

## Verification

The container integration test seeds a disposable legacy workflow with the old webhook, reproduces the managed draft publish conflict, starts the updated container with the previous persistent key and verifies that both workflows are still published. It checks the new route using the authenticated synthetic RelayWA flow and verifies that an existing encrypted fixture credential remains decryptable. Actual paired-device delivery still requires an authorized handset test.

For hosted deployment redeploy the API and n8n from the same revision and set N8N_INBOUND_URL to the actual private n8n host plus `/webhook/relaywa-managed-gowa-inbound`.
