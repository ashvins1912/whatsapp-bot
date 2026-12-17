# Recover local n8n encryption-key mismatch

**Symptom:** `Failed to load command "import:workflow"` and
`Mismatching encryption keys` referring to `/home/node/.n8n/config`.

n8n encrypts credentials with its first installation's encryption key. An existing
Compose volume is authoritative for that key; changing .env cannot re-encrypt
its credentials. Do not delete n8n_data, reset the config, generate a new key
for existing data, delete credentials, or run `docker compose down -v`.

## Local Docker Compose recovery (preserve all volumes)

Update the existing release branch and rebuild the API and n8n together (the internal webhook route has been migrated):

```bash
git switch feature/render-microservices-monorepo
git pull --ff-only
docker compose stop n8n
docker compose up -d --build --force-recreate relaywa n8n
docker compose ps n8n
docker compose logs --tail=60 n8n
```

The strict default startup resolver refuses invalid config or a missing config
on an existing database. Local Compose explicitly uses `preserve-existing`
policy, which makes the stored key authoritative even if .env is stale; the
entrypoint sets the resolved key before workflow import, publish and server start.
It never modifies the config, database, credentials or key. A warning is logged
without printing the key. The policy does not rotate keys. Fresh volumes require
a valid configured encryption key.

To permanently synchronize your local .env, run (Python 3 on the Docker host):

```bash
python3 scripts/repair-n8n-key.py
```

This stops only n8n, reads the original key in memory using a temporary Compose
container, round-trips the candidate environment through Compose without
printing secrets, saves a private ignored .env backup, atomically changes only
the key and recreates only n8n. Do not commit the backup. If the key is exported
in your shell, clear that stale override before future Compose commands.

If the config is missing, malformed, or unavailable, the helper fails
without inventing a new key. Restore the original config/key from your
installation backup. If the command fails after stopping n8n, correct the
reported problem and start n8n again; the existing volume is retained.
Do not share config files, keys, credentials, full Compose config, or .env contents.

## Verification

```bash
curl -fsS http://localhost:5678/healthz/readiness
bash scripts/local-integration-check.sh
```

If voice is enabled, also run `bash scripts/voice-local-check.sh`.
Then perform the authorized handset acceptance described in offline-voice-acceptance.md.

A direct `docker compose exec n8n n8n ...` inherits the configured container
environment, not the entrypoint's selected key. Synchronize .env with the
helper before using direct administrative CLI commands.

Render/private services remain strict to avoid silently overriding a managed
deployment secret. Restore the original stored key into the Render environment
secret through authorized administrative access; never delete the data disk.
This recovery procedure is for the existing local Compose deployment, not a
credential rotation or a migration between encryption keys.

See https://docs.n8n.io/hosting/configuration/configuration-examples/encryption-key/.

If the stored key is accepted but the managed workflow cannot publish because a webhook conflicts, see [webhook recovery](n8n-webhook-recovery.md).
