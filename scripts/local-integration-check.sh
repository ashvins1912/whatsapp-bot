#!/usr/bin/env bash
# Non-mutating local diagnostics. Run from the repository with the user's Compose stack.
# No WhatsApp send calls; no secret, message body or full webhook override URL is printed.
set -euo pipefail
device="${1:-}"
docker compose config --quiet
docker compose ps
docker compose exec -T -e TEST_DEVICE_ID="$device" relaywa node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
const secret=process.env.WHATSAPP_WEBHOOK_SECRET;
assert.ok(secret,'Missing GOWA signing secret');
const n8n=new URL(process.env.N8N_INBOUND_URL);
assert.equal(n8n.pathname,'/webhook/relaywa-managed-gowa-inbound');
let response=await fetch('http://127.0.0.1:3000/api/health',{signal:AbortSignal.timeout(10000)});
const health=await response.json();
assert.ok(response.ok && health.ok && health.db==='postgres' && health.gowa_mode==='live');
console.log('API and PostgreSQL health: PASS');
response=await fetch(new URL('/healthz/readiness',n8n),{signal:AbortSignal.timeout(10000)});
assert.ok(response.ok,'n8n readiness failed');
console.log('n8n readiness: PASS');
const webhook='http://127.0.0.1:3000/api/webhooks/gowa/inbound';
response=await fetch(webhook,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
assert.equal(response.status,401,'Unsigned GOWA webhook must fail');
const raw=JSON.stringify({event:'message.ack',device_id:'diagnostic-only'});
const ts=String(Math.floor(Date.now()/1000));
response=await fetch(webhook,{method:'POST',body:raw,headers:{'content-type':'application/json',
  'x-webhook-timestamp':ts,
  'x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(raw).digest('hex'),
  'x-webhook-signature-256':'sha256='+createHmac('sha256',secret).update(ts+'.'+raw).digest('hex')}});
assert.ok(response.ok);
assert.deepEqual(await response.json(),{ignored:true});
console.log('Signed GOWA ingress and invalid signature rejection: PASS');
const gowa=process.env.GOWA_BASE_URL;
const basic=process.env.GOWA_BASIC_AUTH;
assert.ok(gowa && basic,'GOWA URL/auth must be configured');
const headers={Authorization:'Basic '+Buffer.from(basic).toString('base64')};
response=await fetch(gowa+'/devices',{headers,signal:AbortSignal.timeout(10000)});
assert.ok(response.ok,'GOWA authentication/device list failed');
const list=await response.json();
assert.equal(list.code,'SUCCESS');
assert.ok(Array.isArray(list.results?.data),'Unexpected GOWA API format');
console.log('GOWA authenticated list: PASS; slots='+list.results.data.length);
const id=process.env.TEST_DEVICE_ID;
if(id){
  const path=gowa+'/devices/'+encodeURIComponent(id);
  response=await fetch(path+'/status',{headers,signal:AbortSignal.timeout(10000)});
  assert.ok(response.ok,'Device status unavailable');
  const result=(await response.json()).results;
  assert.ok(result?.is_connected===true && result?.is_logged_in===true,'Device is not connected and logged in');
  console.log('Device session connected: PASS');
  response=await fetch(path+'/webhook',{headers,signal:AbortSignal.timeout(10000)});
  if(response.ok){
    const result=(await response.json()).results;
    const override=result?.webhook_url;
    if(override && override!=='http://relaywa:3000/api/webhooks/gowa/inbound'){
      console.error('Device-specific webhook override differs from the Compose ingress; review it locally.');
      process.exitCode=1;
    } else console.log('Device webhook override: no conflicting override observed');
  } else { console.error('Could not verify per-device webhook configuration');process.exitCode=1; }
}
JS
if [ -n "$device" ]; then
  docker compose exec -T postgres sh -c 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v device="$1"' sh "$device" <<'SQL'
SELECT d.gowa_device_id,d.bot_active,d.connection_status,jsonb_array_length(d.keyword_rules) AS configured_rules,
       s.status AS subscription_status,GREATEST(s.monthly_message_limit-s.messages_used_this_cycle,0) AS remaining_quota
FROM whatsapp_devices d JOIN subscriptions s ON s.user_id=d.user_id WHERE d.gowa_device_id=:'device';
SELECT message_id,state,reason_code,provider_message_id,updated_at
FROM inbound_delivery WHERE device_id=:'device' ORDER BY updated_at DESC LIMIT 10;
SQL
fi
echo 'Local diagnostics complete. Live handset send/receive still requires a paired test account and observed reply.'
