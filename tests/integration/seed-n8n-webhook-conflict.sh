#!/bin/sh
# Only executed against the disposable CI n8n volume.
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
# Model an old workflow already using the generic route and a managed draft which cannot publish.
n8n unpublish:workflow --id=RelayWAGowaInbound
n8n import:workflow --input="$scratch/legacy.json"
n8n publish:workflow --id=RelayWALegacyFixture
n8n import:workflow --input="$scratch/managed-old.json"
if n8n publish:workflow --id=RelayWAGowaInbound >"$scratch/conflict.log" 2>&1; then
  # Some n8n CLI versions report a validation refusal in logs rather than an exit code.
  :
fi
grep -qi 'conflict.*webhook\|webhook.*conflict' "$scratch/conflict.log"
echo 'Reproduced the persisted duplicate webhook publication failure.'
rm -f /home/node/.n8n/.relaywa-workflow-sha256
