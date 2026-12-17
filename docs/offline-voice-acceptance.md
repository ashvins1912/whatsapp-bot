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
   add rules such as "pricing", "track order", "मदद". Use separate English/Hindi rules
   where needed. Send voice notes from a second WhatsApp account, not the paired account.
   No URL, audio bytes, or voice transcript is sent to a cloud LLM.

Voice mode is opt-in and currently supported by the local Compose profile, not the
existing split Render blueprint. Existing text behavior is unchanged when disabled.
The voice sidecar has a 1 GiB memory cap and 2 CPU limit; measure resources on your
architecture. Models are versioned but archives do not have independently verified
checksums in this change. Build-time downloads need internet; runtime does not.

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
| GOWA → n8n → API → quota → send → ledger | Isolated Docker integration test with synthetic speech boundary and provider; replay and failed download |
| Real models and HTTP readiness | Mandatory offline-voice CI job: both model loads, grammar silence test and auth negative control, runtime with network disabled |
| Real spoken Hindi/English commands, varied accents, noise, user local pairing | **Required local live acceptance**; real GOWA sends and receives, ledger reason codes, no duplicate or wrong reply |
| Independent speech precision/recall, throughput and platform resources | **Pending measured deployment acceptance**; collect labeled real audio, negatives/noise, per-language confusion matrix, latency and RSS; no preclaimed accuracy |

For live verification send configured English and Hindi words, silence/unrelated speech,
a repeated webhook, an inactive-bot event, and a low-quota event. Confirm one configured
reply only for authorized commands, no quota usage for unrecognized speech, and no
incorrect SENT status. Cross-language ambiguity is intentionally fail-closed.
