#!/usr/bin/env bash
# CI-only Compose contract check, with disposable fixture environment values.
# Never expand real deployment secrets to terminal output.
set -euo pipefail
export POSTGRES_PASSWORD=fixture JWT_SECRET=fixture DATA_ENCRYPTION_KEY=fixture \
  INTERNAL_N8N_SECRET=fixture N8N_ENCRYPTION_KEY=fixture WHATSAPP_WEBHOOK_SECRET=fixture \
  METRICS_TOKEN=fixture-metrics-token GOWA_BASIC_AUTH=fixture:fixture VOICE_ENABLED=true VOICE_INTERNAL_SECRET=fixture-voice-internal-secret-only
docker compose --profile voice config --format json | python -c '
import json,sys
c=json.load(sys.stdin); services=c["services"]
v=services["voice"]; api=services["relaywa"]; g=services["gowa"]; n=services["n8n"]
assert v["profiles"]==["voice"]
assert not v.get("ports") and v["read_only"] is True
assert set(v["networks"])=={"voice_net"} and c["networks"]["voice_net"]["internal"] is True
assert {"voice_net","relaywa_net"}.issubset(api["networks"])
assert api["environment"]["VOICE_ENABLED"]=="true"
assert api["environment"]["VOICE_URL"]=="http://voice:8090/recognize"
assert api["environment"]["VOICE_INTERNAL_SECRET"]==v["environment"]["VOICE_INTERNAL_SECRET"]
assert g["environment"]["WHATSAPP_AUTO_DOWNLOAD_MEDIA"]=="true"
assert g["environment"]["APP_STATICS_REQUIRE_AUTH"]=="true"
assert g["environment"]["WHATSAPP_WEBHOOK_TIMEOUT"]=="40s"
assert g["environment"]["WHATSAPP_WEBHOOK"]=="http://relaywa:3000/api/webhooks/gowa/inbound"
assert api["environment"]["N8N_INBOUND_URL"]=="http://n8n:5678/webhook/relaywa-managed-gowa-inbound"
assert n["environment"]["BACKEND_URL"]=="http://relaywa:3000"
assert n["environment"]["RELAYWA_N8N_KEY_POLICY"]=="preserve-existing"
print("Compose voice profile and private network, credentials and GOWA/n8n API contract: PASS")
'

docker compose --profile observability config --format json | python -c '
import json,sys
c=json.load(sys.stdin); s=c["services"]; api=s["relaywa"]
assert c["networks"]["observability_net"]["internal"] is True
assert "observability_net" in api["networks"]
assert api["environment"]["TENANT_RLS_ENABLED"] == "true"
for svc in ("prometheus","jaeger"):
 assert s[svc]["profiles"] == ["observability"]
 assert set(s[svc]["networks"]) == {"observability_net"}
 assert all(p["host_ip"] == "127.0.0.1" for p in s[svc]["ports"])
assert s["prometheus"]["secrets"][0]["source"] == "metrics_token"
print("Observability profile, loopback port and authenticated metrics contract: PASS")
'
