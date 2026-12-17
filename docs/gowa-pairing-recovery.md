# GOWA repeated pairing and device registration recovery

## Symptoms

- `device … already exists`: repeated placeholder creation against an existing device ID.
- `pairing ref mismatch in code pair notification`: a phone may be trying to finish an earlier pairing request after another code has been issued, or a pairing session changed.

RelayWA uses the GOWA v10.5.0 device API. The pinned [REST handler](https://github.com/aldinokemal/go-whatsapp-web-multidevice/blob/v10.5.0/src/ui/rest/device.go) accepts a JSON phone field for code pairing. Its [login implementation](https://github.com/aldinokemal/go-whatsapp-web-multidevice/blob/v10.5.0/src/usecase/app.go) opens a detached three-minute QR channel and invokes PairPhone on every code request.

## Local recovery

1. Follow [n8n webhook recovery](n8n-webhook-recovery.md) to pull the branch and rebuild RelayWA/n8n without deleting volumes.
2. Close old pairing dialogs and allow approximately three minutes after the last QR refresh or old pairing attempt. Keep the existing GOWA device slot.
3. Open the existing device's Link dialog, choose **Link with Phone Number** directly (or explicitly choose QR), enter the full country-code number once and request the code.
4. Immediately open WhatsApp > Linked Devices > Link a device > Link with phone number, and enter the latest code once. Wait for the status check to report Connected.
5. If the phone rejects the code, wait for the retry countdown, then request a new code once. Do not repeatedly request codes or mix QR and code pairing. Do not delete a linked device or its data to repair this issue.

## Engineering behavior

| Operation | Protection |
| --- | --- |
| Register slot | GET exact device before POST; concurrent registration requests share one promise; verify exact device after a failed create. |
| Request code | POST JSON once to the pinned device endpoint. Concurrent requests for the same device/number share a promise and successful repeated requests reuse the code for a 120-second local window. |
| Different phone or QR during phone-code pairing | HTTP 409; no new pairing mutation. |
| Phone code during QR session | HTTP 409 while QR request is pending or the approximately three-minute detached QR channel guard is active. Stop the QR view to stop its auto-refresh. |
| Ambiguous provider timeout/failure | Block further pairing mutations during the local retry window; no automatic second code request, query-string phone or legacy fallback. |
| Connection status | Read-only polling in all modal modes; 'Connected' requires the provider's actual paired status. |

The countdown is a **local anti-retry guard**, not proof that a provider code remains valid for that duration. Use codes promptly. Pairing state is ephemeral and scoped to the single API instance (gateway URL and device slot); do not restart the API or run parallel pairing tools during the handshake. Multi-replica deployments would require a shared coordination mechanism. Code pairing targets GOWA v10.5.0; the older QR route fallback is retained separately. No live account is touched by automated tests.

## Verification

```bash
node --import tsx --test server/gowaClient.test.ts
bash scripts/local-integration-check.sh support-6de59f
```

Replace the example device ID with your own. Run the local diagnostics after linking, confirm both is_connected and is_logged_in, then send a configured mixed-case keyword from a separate authorized WhatsApp account and confirm the actual reply arrives. Review the durable inbound delivery record and n8n readiness. A synthetic provider acknowledgement cannot prove handset delivery.
