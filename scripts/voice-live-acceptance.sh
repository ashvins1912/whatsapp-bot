#!/usr/bin/env bash
# Interactive, read-only ledger acceptance. Run only on an isolated authorized
# staging device/subscription; the operator sends messages on their own handset.
# No secrets, sender phone, audio, transcript, or reply bodies are queried/printed.
set -euo pipefail
device="${1:?Usage: $0 <staging-gowa-device-id>}"
if [ ! -t 0 ]; then echo 'Interactive staging acceptance requires a terminal.' >&2; exit 1; fi
if [[ ! "$device" =~ ^[a-zA-Z0-9_-]{1,100}$ ]]; then echo 'Invalid device ID' >&2; exit 1; fi
query() {
  docker compose exec -T -e PGOPTIONS='-c default_transaction_read_only=on' postgres sh -c \
    'psql -X -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v device="$1" -v since="$2"' sh "$device" "${1:-}"
}
quota() { query <<'SQL'
SELECT s.messages_used_this_cycle FROM subscriptions s
JOIN whatsapp_devices d ON d.user_id=s.user_id
WHERE d.gowa_device_id=:'device' AND d.bot_active=true AND s.status='ACTIVE';
SQL
}
start() { query <<'SQL'
SELECT clock_timestamp();
SQL
}
result() { query "$1" <<'SQL'
SELECT count(*)||'|'||count(*) FILTER (WHERE state='SENT' AND provider_message_id IS NOT NULL AND provider_message_id<>'')
||'|'||count(*) FILTER (WHERE state='SKIPPED' AND reason_code='VOICE_NO_MATCH')
||'|'||count(*) FILTER (WHERE state IN ('PROCESSING','SENDING'))
FROM inbound_delivery WHERE device_id=:'device' AND updated_at>=:'since'::timestamptz;
SQL
}
echo 'This check does not send messages. Use a dedicated test device and separate sender; no other traffic.'
echo 'Configure PRICING and कीमत rules with known replies, active bot/subscription, sufficient quota.'
read -r -p 'Enter YES to confirm the authorized isolated staging setup: ' answer
[ "$answer" = YES ] || { echo 'Not run.'; exit 1; }
bash scripts/local-integration-check.sh "$device"
bash scripts/voice-local-check.sh
run_case() {
  local prompt="$1" expected="$2" before after stamp row total sent skipped pending
  before="$(quota)"
  [[ "$before" =~ ^[0-9]+$ ]] || { echo 'Device or active subscription unavailable'; exit 1; }
  stamp="$(start)"
  read -r -p "$prompt Press Enter after sending EXACTLY ONE message: " _
  for _ in $(seq 1 30); do
    row="$(result "$stamp")"
    IFS='|' read -r total sent skipped pending <<< "$row"
    if [ "$total" -gt 1 ]; then echo 'Unexpected concurrent deliveries; stop and rerun in isolation'; exit 1; fi
    if [ "$total" = 1 ] && [ "$pending" = 0 ]; then break; fi
    sleep 2
  done
  after="$(quota)"
  [[ "$after" =~ ^[0-9]+$ ]] || exit 1
  if [ "$expected" = SENT ]; then
    [ "$total" = 1 ] && [ "$sent" = 1 ] && [ "$((after-before))" = 1 ] || { echo 'FAIL: ledger/provider or quota mismatch'; exit 1; }
    read -r -p 'Did the separate handset receive exactly the configured reply once? Type YES: ' answer
  else
    [ "$total" = 1 ] && [ "$skipped" = 1 ] && [ "$after" = "$before" ] || { echo 'FAIL: no-match or quota mismatch'; exit 1; }
    read -r -p 'Did the handset receive NO reply? Type YES: ' answer
  fi
  [ "$answer" = YES ] || { echo 'FAIL: handset observation not confirmed'; exit 1; }
  echo "PASS: $expected, provider receipt and quota checked where applicable."
}
run_case 'Send TEXT: pRiCiNg.' SENT
run_case 'Send TEXT: PRICNG.' SENT
run_case 'Send a clear English VOICE note: Pricing.' SENT
run_case 'Send a clear Hindi VOICE note: कीमत.' SENT
run_case 'Send an OGG WhatsApp voice note containing only silence.' SKIPPED
echo 'LIVE ACCEPTANCE PASSED: 4 operator-confirmed replies and 1 confirmed no-reply; ledger and quota checked.'
echo 'This is a bounded smoke test, not a population-level speech accuracy measurement.'
