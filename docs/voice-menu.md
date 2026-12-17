# WhatsApp voice-note settings

Open a WhatsApp channel's bot configuration. Enable the bot, add keyword rules, select a response and save. The speech switch controls this device. The server switch controls whether Vosk is available at all.

| Device response | Behaviour | Reply quota |
|---|---|---|
| Numbered menu (default when server speech is off) | Sends the first nine nonempty keyword triggers, in order, with English and Hindi instructions. | Prompt is free. A valid selection uses one normal reply. |
| Vosk | Uses the optional Hindi/Indian English container. Unknown speech abstains. | One matched reply |
| Quick replies / list | Experimental GOWA native controls for the first configured price, tracking and support triggers. Includes keywords for typing. | One prompt plus one valid reply |
| Ignore | Skips audio even when Vosk is available. | None |

## Run without a speech service

Set `VOICE_ENABLED=false` in .env. Run `docker compose up -d --build` without the voice profile. If the voice container was already running, stop it with `docker compose --profile voice stop voice`. Switching a device alone doesn't unload the shared models. Compose defaults GOWA media auto-download to the server switch. Overriding WHATSAPP_AUTO_DOWNLOAD_MEDIA affects all gateway media. When only audio metadata arrives, the API discards the URL and forwards a boolean through n8n. The menu never fetches audio or calls speech, Gemini or a transcription provider.

**Upgrade behaviour.** Previously unconfigured active bots now offer the numbered menu when server speech is off. Choose Ignore to preserve silence. No rules means no prompt. A saved Vosk preference falls back to numbers while server recognition is disabled. For Vosk, enable VOICE_ENABLED, set VOICE_INTERNAL_SECRET, allow GOWA media downloads and start the voice profile. See [offline setup](offline-voice-acceptance.md).

## Selection and recovery

For rules price, track and support, the customer receives 1. price, 2. track, 3. support. A single ASCII digit uses the exact stored rule, even if the rules were reordered. Changed or removed rules cannot trigger stale replies. Other text continues through the usual text engine, including its optional AI settings. Audio and digit resolution do not invoke that engine.

The signed GOWA message travels through the published n8n workflow to process-and-send. PostgreSQL records sender and rule fingerprints alongside the provider-confirmed SENT transition. The latest menu per device and sender survives restart. It expires after 10 minutes. Concurrent valid digits compete for one atomic claim. Invalid digits don't consume the choice. A used or expired menu suppresses repeated digits until 10 minutes past expiry. Older rows are cleaned on subsequent prompts. A 30-second cooldown applies to repeat prompts for the same sender. Active subscription, available quota and an enabled bot are required. On ambiguous sends, inspect REVIEW before taking action. Quota is reserved before sending. PostgreSQL is required for live delivery. SQLite is only the development preview.

Native GOWA controls use [v10.5.0 interactive requests](https://github.com/aldinokemal/go-whatsapp-web-multidevice/blob/v10.5.0/docs/interactive-messages.md). The selection ID is bound to the sender, gateway, mode and configured rule. Native controls have no numbered-session timeout. Rendering varies by handset. A provider acknowledgement cannot confirm rendering.

## Optional browser microphone

Set VOICE_MIC_ORIGIN to the public HTTPS origin of the **API** (for example https://api.example.org), recreate RelayWA and check **Include optional browser microphone link** on the numbered menu. For Render, set the variable on relaywa-api. Without HTTPS configuration or a connected international business number the link is omitted. Do not expose n8n, PostgreSQL or GOWA to publish this page.

The API serves /speak/<random-token>. Keep access logs private and redact tokens. The token is valid until expiry, replacement or selection. It resolves the business number on the server. Phone query parameters are ignored. The customer chooses Hindi, Indian English, Kannada or Tamil, explicitly starts the microphone or types, edits the draft and opens WhatsApp. Sending still requires a tap in WhatsApp. Browser speech support varies and may use a remote provider. The page does not upload audio or the draft to RelayWA. WhatsApp receives the draft when opened. This step uses a new utterance and does not transcribe the original voice note.

## Acceptance

1. On a paired staging device with speech disabled, send a voice note from another authorized account. Expect one prompt and unchanged quota. Check the device inbound delivery endpoint for SENT and a provider ID.
2. Reply 9 when only three rules exist, then 2. Expect one exact tracking reply, one quota increment and no duplicate on a second 2. Repeat across senders and after restarting the API.
3. Verify expiry and changed rules. Confirm ordinary text still works. Check queue mode separately. HTTP 202 only confirms enqueue.
4. Test mic denial, manual typing, editable results, destination number and explicit Send on an HTTPS-capable handset. Confirm a used link returns 410.
5. Optionally test native controls on each target client and repeat the Vosk acceptance script in offline mode. CI uses simulated WhatsApp delivery. Record actual device observations separately.
