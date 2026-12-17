# Offline WhatsApp voice commands (local Docker Compose)

This optional profile processes incoming one-to-one OGG WhatsApp voice messages through the
same authenticated GOWA v10.5.0 → n8n → RelayWA delivery ledger as text. It uses Vosk's
Indian English and Hindi models, FFmpeg, and deterministic whole-phrase rule selection.
Vosk is offline speech recognition using trained acoustic models, not an LLM. Grammar
constraints and confidence thresholds reduce but cannot eliminate false recognition.

## Local configuration

1. Update the existing PR branch, preserving your .env and Docker volumes.
2. In .env set `VOICE_ENABLED=true` and set `VOICE_INTERNAL_SECRET` to a fresh
   independent random value of at least 32 characters (`openssl rand -hex 32`).
   Do not commit it. Existing GOWA, n8n, and database secrets must remain configured.
3. From the repository root: `docker compose --profile voice config --quiet`.
4. `docker compose --profile voice up -d --build`. The voice image downloads versioned
   Vosk model archives at build time; runtime inference has no external network access.
5. `docker compose --profile voice ps` and wait for voice and RelayWA to be healthy.
   GOWA is configured to download media, require basic authentication for static media,
   and allow enough time for synchronous inbound processing. n8n automatically imports and
   publishes changed workflow JSON; do not edit the managed workflow in place.
6. In RelayWA, pair/verify device, enable bot, ensure active subscription and quota, and
   add rules such as "pricing", "track order", "कीमत". Use separate English/Hindi rules
   where needed. Send voice notes from a second WhatsApp account, not the paired account.
   No URL, audio bytes, or voice transcript is sent to a cloud LLM.

Voice mode is opt-in. Existing text behavior is unchanged when disabled.
The local voice sidecar has a 1 GiB memory cap and 2 CPU limit. Verify resources
on each target architecture. For optional Render private-service deployment, see
[render-voice-service.md](render-voice-service.md). No paid service is automatically
provisioned by the existing blueprint.

Model archives are SHA-256 pinned in `services/voice/models.sha256` and verified
before extraction. Digests were observed on two independent GitHub CI downloads
from the official HTTPS Vosk model URLs ([push #31](https://github.com/ashvins1912/whatsapp-bot/actions/runs/49985150039)
and [PR #32](https://github.com/ashvins1912/whatsapp-bot/actions/runs/49985154691)).
This is a reproducible repository integrity pin, not an independently signed
publisher digest. Build-time downloads need internet; runtime does not.

## Matching and limits

- Rule grammar is generated per device using actual configured triggers. Supports
  Latin English or Devanagari Hindi phrases (up to 80 characters, 8 words, 100 unique
  phrases total). Mixed-script phrases, digits and unsupported vocabulary are excluded.
- FFmpeg accepts only downloaded GOWA OGG files, up to 2 MiB and 20 seconds.
  Converts to raw PCM s16le mono 16 kHz, bounded execution, no temporary audio files.
- Both available language grammars are evaluated independently. Unknown, incomplete,
  weak or conflicting results do not produce auto-replies. Minimum word confidence
  0.85; deterministic whole-token matching with limited one-edit fuzzy support
  (only for long English words with high-confidence candidates). The actual constrained
  recognizer only accepts in-vocabulary complete phrases. No inferred or AI reply.
- Quota charged only after a valid configured rule is authorized; exact rule snapshot
  is rechecked within the quota transaction. Successful delivery requires provider
  message ID. Duplicate events do not retranscribe/recharge/resend.
- `VOICE_DISABLED`, `VOICE_NO_RULES`, `VOICE_NO_MATCH`, `VOICE_RULE_CHANGED` are
  terminal skips, not sends. Missing media/recognizer failure or uncertain GOWA send
  enters REVIEW, not a false SENT status. Existing reconciliation procedures apply.
- GOWA itself may retain downloaded media in its own storage; configure retention
  according to your policy. The voice service neither persists nor logs audio/transcripts.

## Acceptance matrix

| Gate | Verification method |
|---|---|
| Signed GOWA audio event, path safety, n8n JSON | Node tests using actual workflow expressions; synthetic signed payload |
| Case, fuzzy and multilingual rule isolation | Node deterministic selector tests |
| PCM conversion / invalid/overlong clips | Real FFmpeg unit tests |
| Speech confidence / unknown / segments | Injected recognizer unit tests |
| GOWA → n8n → API → quota → send → ledger | Isolated Docker integration: real generated Ogg/Opus, real FFmpeg and Vosk, synthetic GOWA provider API; bilingual and device-scoped replay, quota, silence and failed download |
| Real models and HTTP readiness | Mandatory offline-voice CI job: both model loads, synthetic positive speech and silence, wrong-reply/auth negative controls, runtime with network disabled |
| Real spoken Hindi/English commands, varied accents, noise, user local pairing | **Required local live acceptance**; real GOWA sends and receives, ledger reason codes, no duplicate or wrong reply |
| Independent speech precision/recall, throughput and platform resources | **Pending measured deployment acceptance**; collect labeled real audio, negatives/noise, per-language confusion matrix, latency and RSS; no preclaimed accuracy |

### Local acceptance commands

```bash
bash scripts/voice-local-check.sh
bash scripts/voice-live-acceptance.sh <staging-gowa-device-id>
```

The first runs a read-only API-to-sidecar test using synthetic silence, including
real bilingual recognition, auth and invalid-media rejection. The second requires
a dedicated authorized staging device with configured pricing and कीमत rules,
and an operator using a second handset. It verifies the exact number of new
ledger events, provider receipt presence, quota deltas and operator-confirmed reply
or no reply. The checker never sends WhatsApp messages itself or prints bodies,
transcripts or credentials. Concurrent traffic or subscription resets invalidate
the bounded check. Do not use a busy production device.

### Accuracy boundaries

The first synthetic speech probe accepted 3 of 4 English and 2 of 4 Hindi
utterances correctly, abstaining on synthetic help and both synthetic मदद variants.
No wrong high-confidence reply was accepted in those eight cases; this is not a
statistically representative human-language accuracy estimate. Keep the
confidence threshold, and use real recorded speech to measure false-negative,
false-positive and confusion rates. Configuring additional verified aliases or
multiword phrases can improve coverage without relaxing fail-closed behavior.

For live verification send configured English and Hindi words, silence/unrelated speech,
a repeated webhook, an inactive-bot event, and a low-quota event. Confirm one configured
reply only for authorized commands, no quota usage for unrecognized speech, and no
incorrect SENT status. Cross-language ambiguity is intentionally fail-closed.

## Expanded corpus evaluation
Use scripts/generate-voice-variants.sh and services/voice/evaluate_corpus.py with network disabled for controlled synthetic and consented local recordings. See [operator guide](architecture/OPERATIONS.md). Synthetic and human-speech evidence must be kept distinct.
