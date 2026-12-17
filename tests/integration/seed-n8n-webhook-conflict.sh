#!/bin/sh
# Only executed inside the running disposable CI n8n instance.
set -eu
test "${RELAYWA_N8N_CONFLICT_FIXTURE:-}" = 1
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
node --input-type=module - "$scratch" <<'JS'
import fs from 'node:fs';
const dir=process.argv[2];
const managed=JSON.parse(fs.readFileSync('/workflows/multi-tenant-gowa-n8n.json','utf8'));
managed.nodes[0].parameters.path='gowa-inbound';
const legacy={
  id:'RelayWALegacyFixture',name:'CI existing independent workflow',active:false,
  nodes:[{...managed.nodes[0],id:'legacy-fixture-node',name:'Legacy webhook',
    webhookId:'legacy-fixture-webhook',parameters:{...managed.nodes[0].parameters,responseMode:'onReceived'}}],
  connections:{},settings:{executionOrder:'v1',saveDataSuccessExecution:'none',saveDataErrorExecution:'none'}
};
fs.writeFileSync(dir+'/legacy.json',JSON.stringify(legacy));
fs.writeFileSync(dir+'/managed-old.json',JSON.stringify(managed));
JS
# Publication is asynchronous on a running n8n. Wait for the unrelated
# legacy route to be registered before trying to publish a competing draft.
n8n import:workflow --input="$scratch/legacy.json"
n8n publish:workflow --id=RelayWALegacyFixture
route_ready() {
  node -e 'fetch("http://127.0.0.1:5678/webhook/gowa-inbound",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'
}
for i in $(seq 1 60); do
  if route_ready; then break; fi
  sleep 2
done
route_ready
n8n unpublish:workflow --id=RelayWAGowaInbound
n8n import:workflow --input="$scratch/managed-old.json"
if n8n publish:workflow --id=RelayWAGowaInbound >"$scratch/conflict.log" 2>&1; then
  # Some n8n CLI versions report a validation refusal in logs rather than an exit code.
  :
fi
grep -Eqi 'conflict.*webhook|webhook.*conflict' "$scratch/conflict.log" || { cat "$scratch/conflict.log"; exit 1; }
echo 'Reproduced the persisted duplicate webhook publication failure.'
rm -f /home/node/.n8n/.relaywa-workflow-sha256
