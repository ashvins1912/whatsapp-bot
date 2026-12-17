# Message history, self-keyword replies and WhatsApp button/link delivery

## Local upgrade (existing Docker Compose)

Keep the original .env, PostgreSQL data, WhatsApp pairing and n8n volumes.

```bash
git switch feature/render-microservices-monorepo
git pull --ff-only
docker compose up -d --build relaywa n8n
docker compose ps
bash scripts/local-integration-check.sh YOUR_DEVICE_SLUG
```

The existing managed n8n workflow and signed ingress URL are unchanged. The
workflow still routes verified owner/self-chat requests to the owner endpoint
and normal customer text/selection requests to the process-and-send endpoint.
No new model, AI service, credential or voice container is required.

## Message history

The Overview and Message History screens refresh independently every five seconds
while visible, refresh when the tab regains focus, and offer a manual Refresh
button. Refreshing does not clear already-loaded rows; a failed request shows a
status and retains the last successful result. Switching accounts aborts the old
request and prevents stale results from being shown to another account.

An acknowledged WhatsApp reply stores the **actual provider request body** in
the encrypted message preview, atomically with the SENT delivery ledger state.
Follow-up and owner confirmation sends also record their acknowledged outbound
text. The tenant-authenticated logs API decrypts these previews and disables
response caching. The history preserves multiline text; CSV exports use the
same authorized data. A GOWA message ID is a provider acceptance, not proof of
handset delivery/read or native button rendering.

Legacy blank rows can recover their original reply when the same owned device
has exactly one SENT ledger entry with the transaction timestamp of that log,
matching recipient, and decryptable content. An ambiguous or unrecoverable
old row says that the original text is unavailable. Manual WhatsApp messages
outside RelayWA and uncertain provider sends are not falsely reported as SENT.

## Test from the linked number itself

1. In RelayWA, select the paired WhatsApp channel, enable the bot and save a rule
   such as trigger `price` with a specific reply.
2. On that same linked WhatsApp phone, open **Message Yourself** and send
   `PRICE` or a minor typo such as `PRCIE`.
3. The bot uses the saved keyword matcher and sends to the verified linked phone
   once. The reply uses the normal quota and durable delivery guard. Unmatched
   self-chat text does not invoke AI, generic replies or commerce actions.
4. Check the reply on the phone and the refreshed Message History.

`SELF_KEYWORD_REPLIES_ENABLED=true` is the default in Compose and Render; set
it to false to disable this optional path. It is independent of
`OWNER_COMMANDS_ENABLED`. Explicit slash commands and valid targeted owner
follow-ups retain precedence if owner commands are enabled. A configured
keyword wins over an ambiguous plain command without its required customer
target (such as a bare `payment`). Only signed phone-originated self-chat text
whose sender/chat/account identity matches the saved connected device is
eligible. API echoes, groups, other outgoing chats, mismatched identities and
unresolved self-chat LIDs are ignored. No automatic replay on an ambiguous send.

## Link and button acceptance

Save a keyword reply such as:

```text
Pricing details: https://example.com/pricing
```

Save another rule such as `support`. Turn on the existing Quick-reply buttons
setting in Bot Configuration. From another authorized WhatsApp number send the
configured keyword in mixed case or with a minor typo.

- RelayWA sends the full body, including configured URLs (Markdown links become
  text plus URL). The QA formatter no longer truncates a URL at 640 characters.
- For GOWA v10.5.0, text replies with this setting send up to three native
  actions (saved keyword quick replies and an optional URL action). The body
  also lists exact keywords and, when the business phone is known, pre-filled
  wa.me links. Buttons map only to current configured rules; opaque IDs are
  HMAC-bound to device, customer and rule version. A selected label is never
  trusted as the keyword. A changed rule or other recipient invalidates the ID.
- Tap the support button to get the exact support reply, or tap a pre-filled
  link and press Send. Self-chat replies use text for maximum compatibility.
- If the pinned provider explicitly rejects the native request with a validation
  error, RelayWA sends the text alternative once. A timeout or absent provider
  message ID stays in REVIEW; it will not automatically send another message.
- Native interactive rendering is experimental in GOWA and can vary by device
  and WhatsApp version. If the handset does not display a native message, turn
  off Quick-reply buttons and test a new message. Plain HTTP(S) URLs remain in
  the text body in this mode. No delivery claim is based only on a UI preview.

## Engineering acceptance

```bash
npm run lint
npm run build
node --import tsx --test server/*.test.ts src/lib/*.test.ts
node --test server/gowaWebhook.test.mjs server/voiceReply.test.mjs services/n8n/resolve-encryption-key.test.mjs
```

The architecture runtime verifies the real API with a disposable PostgreSQL
database and a synthetic GOWA transport: encrypted actual sent body in history,
tenant isolation, unambiguous legacy recovery, self keyword with independent
owner-command flag, signed native request/CTA, cross-sender rejection and
duplicate tap protection. The container gate exercises these normalized
self/chat selection paths through the actual managed n8n workflow. Live WhatsApp
handset rendering, message arrival, and button taps still require an authorized
paired phone; CI does not perform live customer sends.
