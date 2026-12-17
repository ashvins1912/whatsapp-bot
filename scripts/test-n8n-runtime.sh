#!/usr/bin/env bash
# CI-only: real API, n8n, PostgreSQL, Vosk and FFmpeg; synthetic GOWA REST boundary only.
set -euo pipefail
: "${API_IMAGE:=relaywa-api-ci}"
: "${N8N_IMAGE:=relaywa-n8n-ci}"
: "${POSTGRES_IMAGE:=postgres:16-alpine}"
: "${GOWA_IMAGE:=relaywa-gowa-ci}"
: "${VOICE_IMAGE:=relaywa-voice-ci}"
: "${VOICE_FIXTURES_DIR:?Generate voice fixtures first}"
for file in pricing kimat silence; do test -s "$VOICE_FIXTURES_DIR/$file.ogg"; done
prefix="relaywa-test-$$"
net="$prefix-net"
pg="$prefix-pg"
api="$prefix-api"
n8n="$prefix-n8n"
gowa="$prefix-gowa"
provider="$prefix-provider"
voice="$prefix-voice"
n8n_volume="$prefix-n8n-data"
n8n_key="fixture-n8n-encryption-key-not-production"
cleanup() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    # Only synthetic isolated fixture logs; don't use this script with production credentials.
    docker logs "$api" 2>&1 | tail -80 || true
    docker logs "$n8n" 2>&1 | tail -80 || true
    docker logs "$voice" 2>&1 | tail -40 || true
  fi
  docker rm -f -v "$n8n" "$api" "$gowa" "$provider" "$voice" "$pg" >/dev/null 2>&1 || true
  docker volume rm "$n8n_volume" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker image inspect "$POSTGRES_IMAGE" >/dev/null
docker network create --internal "$net" >/dev/null
docker run -d --name "$pg" --network "$net" --network-alias pg \
  -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=relaywa "$POSTGRES_IMAGE" >/dev/null
for i in $(seq 1 60); do
  if docker exec "$pg" pg_isready -U postgres -d relaywa >/dev/null; then break; fi
  sleep 2
done
docker exec "$pg" pg_isready -U postgres -d relaywa
# Exercise migration from the earliest delivery-ledger schema rather than only fresh install.
docker exec "$pg" psql -U postgres -d relaywa -v ON_ERROR_STOP=1 -c \
  "CREATE TABLE inbound_delivery (device_id text NOT NULL,message_id text NOT NULL,state text NOT NULL CHECK (state IN ('PROCESSING','SENDING','SENT','SKIPPED','REVIEW')),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(device_id,message_id));"
docker run -d --name "$voice" --network "$net" --network-alias voice \
  --read-only --tmpfs /tmp:size=16m --memory 1g --cpus 2 \
  -e VOICE_INTERNAL_SECRET=fixture-voice-internal-secret-only "$VOICE_IMAGE" >/dev/null
for i in $(seq 1 60); do
  if docker exec "$voice" python -c 'import urllib.request; assert urllib.request.urlopen("http://127.0.0.1:8090/health",timeout=2).status==200'; then break; fi
  sleep 2
done
docker exec "$voice" python -c 'import urllib.request; assert urllib.request.urlopen("http://127.0.0.1:8090/health",timeout=2).status==200'
docker run -d --name "$gowa" --network "$net" --network-alias mock-gowa \
  --mount "type=bind,src=$PWD/tests/integration/mock-gowa.mjs,dst=/fixture.mjs,readonly" \
  --mount "type=bind,src=$VOICE_FIXTURES_DIR,dst=/fixtures,readonly" \
  --entrypoint node "$API_IMAGE" /fixture.mjs >/dev/null
start_api() {
docker run -d --name "$api" --network "$net" --network-alias relaywa \
  --mount "type=bind,src=$PWD/tests/integration/gowa-n8n-runtime.mjs,dst=/runtime.mjs,readonly" \
  -e INBOUND_QUEUE_ENABLED="$1" -e TENANT_RLS_ENABLED=true -e TENANT_RLS_AUTO_PROVISION=true \
  -e DATABASE_URL=postgresql://postgres:fixture@pg:5432/relaywa -e DATABASE_SSL=false \
  -e JWT_SECRET=fixture-jwt-key-not-production-at-all -e DATA_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
  -e ADMIN_BOOTSTRAP_PASSCODE=fixture-only -e CORS_ALLOWED_ORIGINS=https://fixture.invalid \
  -e INTERNAL_N8N_SECRET=fixture-internal-secret-no-production \
  -e WHATSAPP_WEBHOOK_SECRET=fixture-gowa-signing-secret-no-production \
  -e GOWA_BASE_URL=http://mock-gowa:3000 -e GOWA_PRIVATE_HOST=mock-gowa -e GOWA_BASIC_AUTH=fixture:fixture \
  -e OWNER_COMMANDS_ENABLED=true -e VOICE_ENABLED=true -e VOICE_URL=http://voice:8090/recognize \
  -e VOICE_INTERNAL_SECRET=fixture-voice-internal-secret-only \
  -e N8N_INBOUND_URL=http://n8n:5678/webhook/relaywa-managed-gowa-inbound "$API_IMAGE" >/dev/null
}
start_api false
for i in $(seq 1 60); do
  if docker exec "$api" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then break; fi
  sleep 2
done
docker exec "$api" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
docker exec -i "$pg" psql -U postgres -d relaywa -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO users(id,email,password_hash,name) VALUES('01000000-0000-4000-8000-000000000001','fixture@example.invalid','not-a-login','Fixture');
INSERT INTO subscriptions(user_id) VALUES('01000000-0000-4000-8000-000000000001');
INSERT INTO whatsapp_devices(user_id,gowa_device_id,bot_active,connection_status,keyword_rules) VALUES('01000000-0000-4000-8000-000000000001','fixture-device',true,'CONNECTED','[{"id":"fixture-pricing","trigger":"pricing","reply":"Fixture price details","matchType":"contains"},{"id":"fixture-mixed-hindi","trigger":"कीमत","reply":"Fixture bilingual Hindi details","matchType":"exact"}]'::jsonb);
INSERT INTO whatsapp_devices(user_id,gowa_device_id,bot_active,connection_status,keyword_rules) VALUES('01000000-0000-4000-8000-000000000001','fixture-voice-hi',true,'CONNECTED','[{"id":"fixture-hindi-pricing","trigger":"कीमत","reply":"Fixture Hindi price details","matchType":"exact"}]'::jsonb);
INSERT INTO whatsapp_devices(user_id,gowa_device_id,bot_active,connection_status,phone_number,channel_config,keyword_rules) VALUES('01000000-0000-4000-8000-000000000001','fixture-keyboard',true,'CONNECTED','+919999999999','{"voice_mode":"keyboard","interactive_buttons":false}','[{"id":"fixture-keyboard-price","trigger":"pricing","reply":"Fixture keyboard price","matchType":"contains"}]'::jsonb);
UPDATE whatsapp_devices SET channel_config='{"interactive_buttons":false}' WHERE gowa_device_id IN ('fixture-device','fixture-voice-hi');
INSERT INTO whatsapp_devices(user_id,gowa_device_id,bot_active,connection_status,phone_number,channel_config,keyword_rules)
VALUES('01000000-0000-4000-8000-000000000001','fixture-interactive',true,'CONNECTED','+919999999999','{"interactive_buttons":true}',
'[{"id":"fixture-rich-price","trigger":"pricing","reply":"Fixture rich https://example.invalid/pay","matchType":"contains"},{"id":"fixture-rich-support","trigger":"support","reply":"Fixture rich support","matchType":"exact"}]'::jsonb);
INSERT INTO whatsapp_devices(user_id,gowa_device_id,bot_active,connection_status) VALUES('01000000-0000-4000-8000-000000000001','fixture-off',false,'CONNECTED');
INSERT INTO users(id,email,password_hash,name) VALUES('01000000-0000-4000-8000-000000000002','limit@example.invalid','not-a-login','Limited Fixture');
INSERT INTO subscriptions(user_id,monthly_message_limit) VALUES('01000000-0000-4000-8000-000000000002',0);
INSERT INTO whatsapp_devices(user_id,gowa_device_id,bot_active,connection_status) VALUES('01000000-0000-4000-8000-000000000002','fixture-limit',true,'CONNECTED');
SQL
docker volume create "$n8n_volume" >/dev/null
start_n8n() {
  docker run -d --name "$n8n" --network "$net" --network-alias n8n \
    --mount "type=volume,src=$n8n_volume,dst=/home/node/.n8n" \
    -e "N8N_ENCRYPTION_KEY=$1" -e "RELAYWA_N8N_KEY_POLICY=$2" -e N8N_DIAGNOSTICS_ENABLED=false \
    -e N8N_VERSION_NOTIFICATIONS_ENABLED=false -e N8N_BLOCK_ENV_ACCESS_IN_NODE=false \
    -e EXECUTIONS_DATA_SAVE_ON_SUCCESS=none -e EXECUTIONS_DATA_SAVE_ON_ERROR=none \
    -e EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS=false -e BACKEND_URL=http://relaywa:3000 \
    -e RELAYWA_ALLOW_PRIVATE_HTTP=true -e INTERNAL_N8N_SECRET=fixture-internal-secret-no-production "$N8N_IMAGE" >/dev/null
}
wait_n8n() {
  for i in $(seq 1 90); do
    if docker exec "$api" node -e "fetch('http://n8n:5678/healthz/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then break; fi
    sleep 2
  done
  docker exec "$api" node -e "fetch('http://n8n:5678/healthz/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
}
start_n8n "$n8n_key" strict
wait_n8n
# Real GOWA startup/API check with a disposable, unpaired slot. No pairing, real account or send is attempted.
docker run -d --name "$provider" --network "$net" --network-alias real-gowa \
  -e APP_BASIC_AUTH=fixture:fixture -e WHATSAPP_WEBHOOK=http://relaywa:3000/api/webhooks/gowa/inbound \
  -e WHATSAPP_WEBHOOK_SECRET=fixture-gowa-signing-secret-no-production \
  -e WHATSAPP_WEBHOOK_EVENTS=message "$GOWA_IMAGE" >/dev/null
for i in $(seq 1 45); do
  if docker exec "$api" node -e "fetch('http://real-gowa:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then break; fi
  sleep 2
done
docker exec "$api" node -e "const u='http://real-gowa:3000';(async()=>{let h=await fetch(u+'/health');if(!h.ok)throw Error('GOWA health');let r=await fetch(u+'/devices');if(r.status!==401)throw Error('GOWA basic auth not enforced');r=await fetch(u+'/devices',{headers:{Authorization:'Basic '+Buffer.from('fixture:fixture').toString('base64')}});if(!r.ok)throw Error('GOWA authenticated devices');const d=await r.json();if(d.code!=='SUCCESS'||!Array.isArray(d.results?.data))throw Error('GOWA device response contract')})().catch(e=>{console.error(e.message);process.exit(1)})"
# Validate the exact pinned device discovery contract used to avoid duplicate POST.
docker exec -i "$api" node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
const base='http://real-gowa:3000', id='ci-unpaired-slot';
const headers={Authorization:'Basic '+Buffer.from('fixture:fixture').toString('base64'),'Content-Type':'application/json'};
const request=(path,options={})=>fetch(base+path,{headers,signal:AbortSignal.timeout(10000),...options});
assert.equal((await request('/devices/'+id)).status,404);
assert.ok((await request('/devices',{method:'POST',body:JSON.stringify({device_id:id})})).ok);
const slot=await request('/devices/'+id);
assert.ok(slot.ok);
assert.equal((await slot.json()).results.id,id);
const status=await request('/devices/'+id+'/status');
assert.ok(status.ok);
const state=(await status.json()).results;
assert.equal(state.is_logged_in,false);
console.log('Pinned GOWA missing/created/existing placeholder and unpaired status: PASS');
JS
docker exec "$api" node /runtime.mjs
# Assert actual durable state, quota, and no false SENT log (failure stays REVIEW).
actual=$(docker exec "$pg" psql -U postgres -d relaywa -At -v ON_ERROR_STOP=1 -c \
  "SELECT state||':'||COALESCE(provider_message_id,'') FROM inbound_delivery ORDER BY message_id; SELECT messages_used_this_cycle FROM subscriptions ORDER BY user_id; SELECT count(*) FROM message_logs WHERE status='SENT'; SELECT count(*) FROM inbound_delivery WHERE payload_enc LIKE 'enc:v1:%' AND reply_enc LIKE 'enc:v1:%'; SELECT reason_code FROM inbound_delivery WHERE state='SKIPPED' ORDER BY message_id;")
expected=$'SENT:fixture-provider-1\nREVIEW:\nSENT:fixture-provider-2\nSENT:fixture-provider-3\nSKIPPED:\nSKIPPED:\nSENT:fixture-provider-4\nSKIPPED:\nREVIEW:\nSENT:fixture-provider-6\nSENT:fixture-provider-5\nSENT:fixture-provider-7\nSENT:fixture-provider-8\nSENT:fixture-provider-9\nSENT:fixture-provider-14\nSENT:fixture-provider-13\nSENT:fixture-provider-12\n15\n0\n14\n13\nBOT_INACTIVE\nQUOTA_EXCEEDED\nVOICE_NO_MATCH'
test "$actual" = "$expected" || { printf 'Unexpected fixture DB state:\n%s\n' "$actual"; exit 1; }
# Verify persistent volume workflow stays active after restart.
docker restart "$n8n" >/dev/null
for i in $(seq 1 90); do
  if docker exec "$api" node -e "fetch('http://n8n:5678/healthz/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then break; fi
  sleep 2
done
docker exec "$api" node -e "fetch('http://n8n:5678/webhook/relaywa-managed-gowa-inbound',{method:'POST',headers:{'content-type':'application/json','x-internal-secret':'fixture-internal-secret-no-production'},body:JSON.stringify({gowa_device_id:'fixture-device',sender_phone:'15550000002',message_text:'Hello',message_id:'id-1'})}).then(async r=>{const j=await r.json();if(!r.ok||j.deduplicated!==true||j.sent!==true)process.exit(1)}).catch(()=>process.exit(1))"
# Add a disposable encrypted fixture credential before recreating with a mismatching key.
# Never use these decrypted export operations on real user credentials.
docker exec "$n8n" node -e 'require("fs").writeFileSync("/tmp/relaywa-fixture-credential.json",JSON.stringify([{id:"RelayWAFixtureCred",name:"CI fixture credential",type:"httpBasicAuth",data:{user:"synthetic-user",password:"synthetic-password"}}]),{mode:0o600})'
docker exec "$n8n" n8n import:credentials --input=/tmp/relaywa-fixture-credential.json
docker exec "$n8n" rm -f /tmp/relaywa-fixture-credential.json
# Seed a competing published route on the running instance so the legacy
# webhook entity exists at the moment n8n validates the old managed draft.
docker cp tests/integration/seed-n8n-webhook-conflict.sh "$n8n":/tmp/seed-conflict.sh
docker exec -e RELAYWA_N8N_CONFLICT_FIXTURE=1 "$n8n" /bin/sh /tmp/seed-conflict.sh
docker rm -f "$n8n" >/dev/null
start_n8n "changed-fixture-key-not-production" strict
exit_code="$(timeout 45 docker wait "$n8n")"
test "$exit_code" != 0
docker logs "$n8n" 2>&1 | grep -q "does not match persistent n8n settings"
docker rm "$n8n" >/dev/null
start_n8n "changed-fixture-key-not-production" preserve-existing
wait_n8n
docker exec "$n8n" node -e 'require("node:assert/strict").equal(JSON.parse(require("node:fs").readFileSync("/home/node/.n8n/config","utf8")).encryptionKey,"fixture-n8n-encryption-key-not-production")'
# docker exec inherits container config, not the entrypoint environment; resolve persisted key for this fixture CLI.
docker exec "$n8n" /bin/sh -c 'set -eu; export N8N_ENCRYPTION_KEY="$(node /opt/relaywa-resolve-encryption-key.mjs)"; n8n export:credentials --all --decrypted --output=/tmp/relaywa-fixture-decrypted.json'
docker exec "$n8n" node -e 'const a=require("node:assert/strict");const v=JSON.parse(require("node:fs").readFileSync("/tmp/relaywa-fixture-decrypted.json","utf8")).find(c=>c.name==="CI fixture credential");a.ok(v);a.equal(v.data.user,"synthetic-user");a.equal(v.data.password,"synthetic-password")'
docker exec "$n8n" rm -f /tmp/relaywa-fixture-decrypted.json
docker exec "$api" node -e "fetch('http://n8n:5678/webhook/relaywa-managed-gowa-inbound',{method:'POST',headers:{'content-type':'application/json','x-internal-secret':'fixture-internal-secret-no-production'},body:JSON.stringify({gowa_device_id:'fixture-device',sender_phone:'15550000002',message_text:'Hello',message_id:'id-1'})}).then(async r=>{const j=await r.json();if(!r.ok||j.deduplicated!==true||j.sent!==true)process.exit(1)}).catch(()=>process.exit(1))"
# Both routes must be registered after recovery. The legacy workflow still owns its own route.
docker exec "$api" node -e 'const a=require("node:assert/strict"); fetch("http://n8n:5678/webhook/gowa-inbound",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).then(async r=>{a.ok(r.ok);a.match(await r.text(),/Workflow was started/i)}).catch(e=>{console.error(e.message);process.exit(1)})'
docker exec "$n8n" /bin/sh -c 'set -eu; export N8N_ENCRYPTION_KEY="$(node /opt/relaywa-resolve-encryption-key.mjs)"; ids="$(n8n list:workflow --active=true --onlyId)"; printf "%s\n" "$ids" | grep -Fxq RelayWALegacyFixture; printf "%s\n" "$ids" | grep -Fxq RelayWAGowaInbound'
echo "Persisted duplicate webhook conflict: reserved path recovered, legacy workflow still published, encrypted credential still decrypts."
echo "Persisted n8n key mismatch: strict rejection, local preservation, workflow reimport and credential decryption passed."
echo "CI production integration with real offline recognition and synthetic GOWA delivery boundary passed."

# Real n8n queue acknowledgement + provider confirmation through persisted worker.
docker rm -f "$api" >/dev/null
start_api true
for i in $(seq 1 60); do
  if docker exec "$api" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then break; fi
  sleep 2
done
docker exec "$api" node -e 'const a=require("node:assert/strict");fetch("http://n8n:5678/webhook/relaywa-managed-gowa-inbound",{method:"POST",headers:{"content-type":"application/json","x-internal-secret":"fixture-internal-secret-no-production"},body:JSON.stringify({gowa_device_id:"fixture-device",sender_phone:"15550000002",message_text:"pricing",message_id:"id-queue"})}).then(async r=>{a.ok(r.ok);a.deepEqual(await r.json(),{queued:true,sent:false,deduplicated:false})}).catch(e=>{console.error(e);process.exit(1)})'
for i in $(seq 1 60); do
  state=$(docker exec "$pg" psql -U postgres -d relaywa -At -c "SELECT state FROM inbound_jobs WHERE message_id='id-queue'")
  if [ "$state" = SENT ]; then break; fi
  sleep 1
done
test "$state" = SENT
docker exec "$api" node -e 'const a=require("node:assert/strict");fetch("http://n8n:5678/webhook/relaywa-managed-gowa-inbound",{method:"POST",headers:{"content-type":"application/json","x-internal-secret":"fixture-internal-secret-no-production"},body:JSON.stringify({gowa_device_id:"fixture-device",sender_phone:"15550000002",message_text:"pricing",message_id:"id-queue"})}).then(async r=>{a.ok(r.ok);a.deepEqual(await r.json(),{sent:true,deduplicated:true})}).catch(e=>{console.error(e);process.exit(1)})'
actual=$(docker exec "$pg" psql -U postgres -d relaywa -At -c "SELECT count(*) FROM inbound_delivery WHERE message_id='id-queue' AND state='SENT' AND provider_message_id IS NOT NULL")
test "$actual" = 1
echo "Real n8n queued acknowledgement, worker confirmation and duplicate gate passed."
