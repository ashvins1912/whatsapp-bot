import type { Express } from 'express';
import {
  cancelPendingOwnerConfirmations,
  claimOwnerCommandKey,
  createCustomerFollowup,
  findChannelWithSecretsBySlug,
  getPaymentProfile,
  listFollowupRules,
  listPendingOwnerConfirmations,
  recordOutboundFollowupResult,
  reserveOutboundFollowupQuota,
  updateDeviceConnection,
  updatePendingOwnerConfirmationAmount,
} from '../db';
import { dispatchFollowupTaskMessage, renderFollowupCustomerBody } from './commerce';
import { deliveryKey } from '../gowaWebhook.mjs';
import { checkGowaDeviceStatus, sendGowaPresentedReply } from '../gowaClient';
import { syncSingleDeviceWithGowa } from '../services/gowaStatusSync';
import { resolvePaymentQrImageDataUrl } from '../services/paymentQr';
import { formatShortTaskRef } from '../../src/lib/commerceFollowup';
import {
  getGowaContext,
  GOWA_BASE_URL,
  INTERNAL_N8N_SECRET,
  internalSecretMiddleware,
  OWNER_COMMANDS_ENABLED,
  SELF_KEYWORD_REPLIES_ENABLED,
} from '../runtime';
import { processInbound } from '../services/inbound';
import {
  operationSelectionId,
  resolveButtonOperation,
  resolveReplyChoice,
  stripLinksFromMessageText,
  type QuickReplyButton,
} from '../services/replyPresentation';
import { selectionFormat } from '../services/voiceMenu';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';
import { tenantScope } from '../tenantScope';
import { resolveLocalCurrencyCode } from '../../src/lib/geoCurrency';
import {
  buildOwnerBatchConfirmationPrompt,
  formatAmountWithCurrency,
  OWNER_COMMAND_LABELS,
  ownerCommandErrorText,
  ownerCommandHelpText,
  parseOwnerCommandChain,
  parseOwnerConfirmationDecision,
  shouldConfirmOwnerCommandBatch,
} from '../../src/lib/ownerCommands';
import { parseSelfChatControlCommand } from '../../src/lib/privacyCrypto';
import {
  clearOwnerTakeover,
  clearTenantEncryptionKey,
  formatPrivacyStatusSummary,
  getTenantPrivacyStatus,
  recordOwnerTakeover,
  setTenantEncryptionKey,
  unassignBotFromChat,
  updateTenantPrivacySettings,
} from '../services/privacyStateStore';
import {
  assignAndOptionallyReply,
  assignAndReplyAllPending,
  formatPendingChatsSummary,
} from '../services/botHandoff';

const phoneJid = /^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/i;

export interface HandlerResult {
  status: number;
  body: Record<string, unknown>;
}

export async function handleNormalizedOwnerCommand(body: Record<string, unknown>): Promise<HandlerResult> {
  const outcome = (reason: string, handled = false, sent = false, deduplicated = false, allowed = true): HandlerResult => ({
    status: 200,
    body: { handled, sent, deduplicated, allowed, reason },
  });
  if (!OWNER_COMMANDS_ENABLED && !SELF_KEYWORD_REPLIES_ENABLED) return outcome('OWNER_COMMANDS_DISABLED');
  const {
    owner_command,
    gowa_device_id: deviceId,
    chat_jid,
    sender_jid,
    owner_jid,
    message_id: id,
    message_text: rawText,
    selection_id: rawSelectionId,
  } = body || {};
  const text = typeof rawText === 'string' ? rawText : '';
  const selectionId = typeof rawSelectionId === 'string' ? rawSelectionId : '';
  if (
    owner_command !== true ||
    typeof deviceId !== 'string' ||
    !deviceId.trim() ||
    deviceId.length > 100 ||
    typeof id !== 'string' ||
    !id.trim() ||
    id.length > 200 ||
    (!text.trim() && !selectionFormat.test(selectionId)) ||
    text.length > 2000 ||
    typeof chat_jid !== 'string' ||
    typeof sender_jid !== 'string' ||
    typeof owner_jid !== 'string'
  ) {
    return { status: 400, body: { error: 'Invalid normalized owner command' } };
  }

  const chat = phoneJid.exec(chat_jid)?.[1];
  const sender = phoneJid.exec(sender_jid)?.[1];
  const owner = phoneJid.exec(owner_jid)?.[1];
  if (!chat || !sender || !owner || owner !== sender) return outcome('UNSUPPORTED_OWNER_IDENTITY');
  if (chat !== owner && !OWNER_COMMANDS_ENABLED) return outcome('OWNER_COMMANDS_DISABLED');
  if (!GOWA_BASE_URL) return { status: 503, body: { error: 'GOWA unavailable' } };

    try {
      const found = await findChannelWithSecretsBySlug(deviceId);
      const rawDevice = found?.device;
      const device =
        rawDevice &&
        rawDevice.channel_type === 'WHATSAPP_GOWA' &&
        (rawDevice.connection_status !== 'CONNECTED' || !rawDevice.phone_number)
          ? await syncSingleDeviceWithGowa(rawDevice, {
              gowaEnabled: Boolean(GOWA_BASE_URL),
              checkStatus: (gowaDevId, currentPhone) =>
                checkGowaDeviceStatus(getGowaContext(), gowaDevId, currentPhone),
              updateConnection: updateDeviceConnection,
            })
          : rawDevice;
      if (
        !device ||
        device.channel_type !== 'WHATSAPP_GOWA' ||
        device.connection_status !== 'CONNECTED' ||
        device.phone_number?.replace(/\D/g, '') !== owner
      ) {
        return outcome('UNVERIFIED_OWNER');
      }

      const sendSelfMessage = async (
        message: string,
        suffix = 'owner-confirm:' + id,
        buttons: QuickReplyButton[] = []
      ) => {
        try {
          const quota = await reserveOutboundFollowupQuota({ userId: device.user_id, deviceId: device.id });
          if (!quota.ok) return false;
          const cleanBody = stripLinksFromMessageText(message);
          let sent = false;
          try {
            await sendGowaPresentedReply(
              getGowaContext(),
              deviceId,
              owner,
              { body: cleanBody, buttons },
              deliveryKey(deviceId, suffix)
            );
            sent = true;
          } finally {
            await recordOutboundFollowupResult({
              userId: device.user_id,
              deviceId: device.id,
              recipientContact: owner,
              sent,
              message: cleanBody,
            });
          }
          return sent;
        } catch {
          return false;
        }
      };

      const ownerScope = { device: deviceId, sender: owner, key: INTERNAL_N8N_SECRET };
      const ownerOpDecision =
        chat === owner && selectionId
          ? resolveButtonOperation(ownerScope, selectionId)
          : undefined;

      // 0. If owner tapped a self-chat saved keyword button, route it through processInbound
      if (chat === owner && selectionId && !ownerOpDecision && SELF_KEYWORD_REPLIES_ENABLED) {
        const matchedChoice = resolveReplyChoice(device.keyword_rules, ownerScope, selectionId);
        if (matchedChoice) {
          const ownerPayProfile = await getPaymentProfile(device.user_id).catch(() => null);
          const resolvedCurrency = resolveLocalCurrencyCode({
            profileCurrency: ownerPayProfile?.default_currency,
            phoneDigits: owner,
          });
          const result = await processInbound({
            device: deviceId,
            id,
            sender: owner,
            message: matchedChoice.trigger,
            selfKeyword: true,
            currency: resolvedCurrency,
          });
          if (result.status !== 200) return { status: result.status, body: result.body as Record<string, unknown> };
          return outcome(
            result.body.sent ? 'SELF_KEYWORD_SENT' : result.body.reason || 'SELF_KEYWORD_SKIPPED',
            true,
            result.body.sent === true,
            result.body.deduplicated === true,
            result.body.allowed !== false
          );
        }
      }

      // 0b. Verified owner wrote directly inside a customer chat — pause bot replies for that customer!
      if (chat !== owner && !text.startsWith('/')) {
        const privacyStatus = getTenantPrivacyStatus(`user:${device.user_id}`);
        if (privacyStatus.autoPauseOnOwnerReply) {
          recordOwnerTakeover(`user:${device.user_id}`, deviceId, chat, { reason: 'owner_replied' });
        }
      }

      // 0c. Self-chat privacy, auto-reply ON/OFF, pause/resume chat, and AES-256-GCM key commands
      if (chat === owner && text) {
        const control = parseSelfChatControlCommand(text);
        if (control) {
          if (!(await claimOwnerCommandKey(deviceId, id))) {
            return outcome('OWNER_COMMAND_ALREADY_CLAIMED', true, false, true);
          }
          const tKey = `user:${device.user_id}`;
          let msg = '';
          if (control.kind === 'auto_reply_off') {
            updateTenantPrivacySettings(tKey, { autoReplyEnabled: false });
            msg = '✅ Auto-reply is now OFF (paused everywhere). Send "auto reply on" anytime to reactivate.';
          } else if (control.kind === 'auto_reply_on') {
            updateTenantPrivacySettings(tKey, { autoReplyEnabled: true });
            msg = '✅ Auto-reply is now ON (active).';
          } else if (control.kind === 'pause_chat' && control.targetPhone) {
            recordOwnerTakeover(tKey, deviceId, control.targetPhone, {
              reason: 'owner_replied',
              cooldownMinutes: control.cooldownMinutes,
            });
            msg = `✅ Bot paused for +${control.targetPhone}.`;
          } else if (control.kind === 'resume_chat' && control.targetPhone) {
            clearOwnerTakeover(tKey, deviceId, control.targetPhone);
            msg = `✅ Bot resumed for +${control.targetPhone}.`;
          } else if (control.kind === 'assign_bot' && control.targetPhone) {
            const assignMode = control.assignMode || 'new_only';
            const res = await assignAndOptionallyReply({
              tenantKey: tKey,
              scopeKey: deviceId,
              contactKey: control.targetPhone,
              mode: assignMode,
              durationMinutes: control.cooldownMinutes,
              assignedBy: 'owner_command',
              triggerId: id,
            });
            const durText = control.cooldownMinutes ? ` for ${control.cooldownMinutes}m` : '';
            if (assignMode === 'reply_and_new') {
              msg = res.replied
                ? `✅ Bot assigned to +${control.targetPhone}${durText} and replied to their last waiting message. It will handle new messages too.`
                : res.reason === 'ASSIGNED_NO_PENDING_MESSAGE'
                  ? `✅ Bot assigned to +${control.targetPhone}${durText}. No waiting unanswered message found, so it will handle all new messages.`
                  : `✅ Bot assigned to +${control.targetPhone}${durText}. Could not auto-reply to the previous message (${res.reason}), will handle new messages.`;
            } else {
              msg = `✅ Bot assigned to +${control.targetPhone}${durText} for upcoming new messages. Send "unassign bot +${control.targetPhone}" to take control back.`;
            }
          } else if (control.kind === 'unassign_bot' && control.targetPhone) {
            const existed = unassignBotFromChat(tKey, deviceId, control.targetPhone);
            msg = existed
              ? `✅ Bot unassigned from +${control.targetPhone}. You have control again.`
              : `ℹ️ No active bot assignment found for +${control.targetPhone}.`;
          } else if (control.kind === 'assign_all_pending') {
            const batch = await assignAndReplyAllPending({
              tenantKey: tKey,
              scopeKey: deviceId,
              maxBatch: 10,
              triggerId: id,
            });
            msg =
              batch.totalWaiting === 0
                ? 'ℹ️ No unanswered chats are waiting right now.'
                : `✅ Assigned bot to ${batch.processed}/${batch.totalWaiting} waiting chat(s); sent ${batch.repliedCount} immediate ${batch.repliedCount === 1 ? 'reply' : 'replies'}.`;
          } else if (control.kind === 'pending_chats') {
            msg = formatPendingChatsSummary(getTenantPrivacyStatus(tKey));
          } else if (control.kind === 'auto_assign_setting') {
            const updated = updateTenantPrivacySettings(tKey, {
              autoAssignUnansweredEnabled: control.autoAssignEnabled ?? true,
              ...(control.autoAssignMinutes !== undefined
                ? { autoAssignAfterMinutes: control.autoAssignMinutes }
                : {}),
            });
            msg = updated.autoAssignUnansweredEnabled
              ? `✅ Auto-assign unanswered chats is ON (after ${updated.autoAssignAfterMinutes} min without your reply).`
              : '✅ Auto-assign unanswered chats is OFF.';
          } else if (control.kind === 'set_key') {
            try {
              const st = setTenantEncryptionKey(tKey, control.secretKey || '');
              msg = `🔐 Encryption key active (${st.encryption.algorithm}, ID ${st.encryption.fingerprint}, ~${st.encryption.groverMarginBits}-bit quantum margin). Your raw passphrase was NOT saved.`;
            } catch (err) {
              msg = `⚠️ ${err instanceof Error ? err.message : 'Please use a stronger key (8+ characters).'}`;
            }
          } else if (control.kind === 'clear_key') {
            clearTenantEncryptionKey(tKey);
            msg = '✅ Custom encryption key cleared from active memory.';
          } else if (control.kind === 'privacy_status') {
            msg = formatPrivacyStatusSummary(getTenantPrivacyStatus(tKey), 'en');
          }
          if (msg) {
            await sendSelfMessage(msg, `owner-privacy:${id}`);
            return outcome(`PRIVACY_${control.kind.toUpperCase()}`, true, true);
          }
        }
      }

      // 1. Check if owner clicked Confirm/Cancel button OR replied YES / CANCEL in self-chat
      if (chat === owner && OWNER_COMMANDS_ENABLED) {
        const decision =
          ownerOpDecision?.kind === 'owner_confirm'
            ? ({ decision: 'CONFIRM' as const })
            : ownerOpDecision?.kind === 'owner_cancel'
              ? ({ decision: 'CANCEL' as const })
              : text
                ? parseOwnerConfirmationDecision(text)
                : null;
        if (decision) {
          const pending = await tenantScope(device.user_id, () =>
            listPendingOwnerConfirmations(device.user_id, device.id)
          );
          if (pending.length > 0) {
            if (!(await claimOwnerCommandKey(deviceId, id))) {
              return outcome('OWNER_COMMAND_ALREADY_CLAIMED', true, false, true);
            }
            return await tenantScope(device.user_id, async () => {
              if (decision.decision === 'CANCEL') {
                const cancelled = await cancelPendingOwnerConfirmations(device.user_id, device.id);
                await sendSelfMessage(
                  `❌ Rejected ${cancelled} pending customer ${cancelled === 1 ? 'request' : 'requests'}. Nothing was sent.`
                );
                return outcome('OWNER_BATCH_CANCELLED', true, false);
              }

              const profile = await getPaymentProfile(device.user_id);

              let sentCount = 0;
              const sentLines: string[] = [];
              try {
                for (let idx = 0; idx < pending.length; idx += 1) {
                  const task = pending[idx];
                  if (decision.amountOverride && !task.amount_display) {
                    const taskCurrency = resolveLocalCurrencyCode({
                      explicitCurrency: task.currency_code,
                      profileCurrency: profile.default_currency,
                      phoneDigits: task.customer_contact || owner,
                    });
                    await updatePendingOwnerConfirmationAmount(
                      device.user_id,
                      task.id,
                      formatAmountWithCurrency(decision.amountOverride, taskCurrency)
                    );
                  }
                  const result = await dispatchFollowupTaskMessage({
                    userId: device.user_id,
                    taskId: task.id,
                    idempotencyKey: deliveryKey(deviceId, `owner-send:${id}:${idx}`),
                  });
                  if (result.dispatched) {
                    sentCount += 1;
                    const shortRef = formatShortTaskRef(task.id);
                    sentLines.push(
                      `• +${task.customer_contact.replace(/^\+/, '')}${result.task?.amount_display ? ` (${result.task.amount_display})` : ''} · Ref: ${shortRef} · UUID: ${task.id}`
                    );
                  }
                }
              } catch (error) {
                const reason = error instanceof Error ? error.message : '';
                if (reason === 'QUOTA_EXCEEDED' || reason === 'SUBSCRIPTION_INACTIVE') {
                  return outcome(reason, true, sentCount > 0, false, false);
                }
                return { status: 502, body: { error: 'Owner delivery requires reconciliation' } };
              }

              if (profile.owner_send_self_receipt !== false) {
                const summary =
                  sentCount > 0
                    ? `✅ Sent to ${sentCount}/${pending.length} customer${pending.length === 1 ? '' : 's'}:\n${sentLines.join('\n')}`
                    : '⚠️ Delivery could not be confirmed. Verify and retry from Orders & Payments.';
                await sendSelfMessage(summary);
              }
              return outcome(
                sentCount > 0 ? 'OWNER_BATCH_CONFIRMED' : 'OWNER_DELIVERY_UNCONFIRMED',
                true,
                sentCount > 0
              );
            });
          }
        }
      }

      // 2. Parse single or chained natural self-messages / customer /slash commands
      const chain = parseOwnerCommandChain(text, {
        chat: chat === owner ? 'self' : 'customer',
        ownerDigits: owner,
        chatDigits: chat,
      });

      // Verified Message Yourself text can exercise the real saved keyword path even
      // with owner commands disabled. Targeted follow-ups with phone numbers retain precedence.
      const selfRule =
        chat === owner && SELF_KEYWORD_REPLIES_ENABLED && !text.trim().startsWith('/')
          ? matchKeywordIntelligent(text, device.keyword_rules).rule
          : null;
      const hasTargetedCommand =
        chain.kind === 'chain' &&
        chain.commands.some((c) => Boolean(c.target_phone) && c.target_phone !== owner);

      if (selfRule && (!OWNER_COMMANDS_ENABLED || !hasTargetedCommand)) {
        const ownerPayProfile = await getPaymentProfile(device.user_id).catch(() => null);
        const resolvedCurrency = resolveLocalCurrencyCode({
          profileCurrency: ownerPayProfile?.default_currency,
          phoneDigits: owner,
        });
        const result = await processInbound({
          device: deviceId,
          id,
          sender: owner,
          message: text,
          selfKeyword: true,
          currency: resolvedCurrency,
        });
        if (result.status !== 200) return { status: result.status, body: result.body as Record<string, unknown> };
        return outcome(
          result.body.sent ? 'SELF_KEYWORD_SENT' : result.body.reason || 'SELF_KEYWORD_SKIPPED',
          true,
          result.body.sent === true,
          result.body.deduplicated === true,
          result.body.allowed !== false
        );
      }

      if (!OWNER_COMMANDS_ENABLED) return outcome('NOT_A_COMMAND');
      if (chain.kind === 'not_command') return outcome('NOT_A_COMMAND');
      if (!(await claimOwnerCommandKey(deviceId, id))) {
        return outcome('OWNER_COMMAND_ALREADY_CLAIMED', true, false, true);
      }

      return await tenantScope(device.user_id, async () => {
        if (chain.kind === 'error') {
          const confirmed = await sendSelfMessage(
            chain.help_prompt || ownerCommandErrorText(chain.keyword, chain.error)
          );
          return outcome(
            confirmed ? 'OWNER_ERROR_CONFIRMED' : 'OWNER_CONFIRMATION_UNAVAILABLE',
            true
          );
        }

        if (chain.kind === 'help') {
          const confirmed = await sendSelfMessage(ownerCommandHelpText());
          return outcome(
            confirmed ? 'OWNER_HELP_CONFIRMED' : 'OWNER_CONFIRMATION_UNAVAILABLE',
            true
          );
        }

        const validCommands = chain.commands.filter(
          (c) => /^[1-9]\d{7,14}$/.test(c.target_phone) && c.target_phone !== owner
        );
        if (validCommands.length === 0) {
          return outcome('INVALID_CUSTOMER_TARGET', true);
        }

        const [profile, rules] = await Promise.all([
          getPaymentProfile(device.user_id),
          listFollowupRules(device.user_id),
        ]);
        const effectiveConfirmMode = chain.confirm_override || profile.owner_confirm_mode || 'smart';
        const needsConfirmation =
          chat === owner && shouldConfirmOwnerCommandBatch(validCommands, effectiveConfirmMode);
        const batchCurrency = resolveLocalCurrencyCode({
          profileCurrency: profile.default_currency,
          phoneDigits: validCommands[0]?.target_phone || owner,
        });

        if (needsConfirmation) {
          const previewBodies: string[] = [];
          for (const cmd of validCommands) {
            const triggerType = cmd.action === 'HELP' ? 'PAYMENT_REQUEST' : cmd.action;
            const cmdCurrency = resolveLocalCurrencyCode({
              profileCurrency: profile.default_currency,
              phoneDigits: cmd.target_phone || owner,
            });
            const amountDisplay = formatAmountWithCurrency(cmd.amount_display, cmdCurrency);
            const createdTask = await createCustomerFollowup(device.user_id, {
              device_id: device.id,
              trigger_type: triggerType,
              customer_name: '',
              customer_contact: cmd.target_phone,
              order_id: cmd.order_id,
              product_name: cmd.note,
              amount_display: amountDisplay,
              currency_code: cmdCurrency,
              status: 'PENDING_CONFIRMATION',
            });
            const shortRef = formatShortTaskRef(createdTask.id);
            const resolvedQr = await resolvePaymentQrImageDataUrl({
              profile,
              task: createdTask,
              amountDisplay,
              currencyCode: cmdCurrency,
              orderId: cmd.order_id,
              shortRef,
            });
            const { rendered } = renderFollowupCustomerBody({
              profile,
              rules,
              trigger_type: triggerType,
              customer_name: '',
              order_id: cmd.order_id,
              product_name: cmd.note,
              amount_display: amountDisplay,
              currency_code: cmdCurrency,
              task_id: createdTask.id,
              custom_qr_data_url: resolvedQr.qrDataUrl || undefined,
            });
            previewBodies.push(rendered);
          }
          const promptText = buildOwnerBatchConfirmationPrompt(
            validCommands,
            batchCurrency,
            { previewBodies }
          );
          const interactiveEnabled = found?.secrets.interactive_buttons !== false;
          const confirmButtons: QuickReplyButton[] = interactiveEnabled
            ? [
                {
                  name: 'quick_reply',
                  params: {
                    display_text: 'Confirm / Send',
                    id: operationSelectionId(ownerScope, { kind: 'owner_confirm' }),
                  },
                },
                {
                  name: 'quick_reply',
                  params: {
                    display_text: 'Reject',
                    id: operationSelectionId(ownerScope, { kind: 'owner_cancel' }),
                  },
                },
              ]
            : [];
          const prompted = await sendSelfMessage(promptText, 'owner-confirm:' + id, confirmButtons);
          return outcome(
            prompted ? 'OWNER_CONFIRMATION_REQUESTED' : 'OWNER_CONFIRMATION_UNAVAILABLE',
            true,
            false
          );
        }

        // Send directly to destination number(s)
        let sentCount = 0;
        const sentSummary: string[] = [];
        const sentRefs: string[] = [];
        try {
          for (let idx = 0; idx < validCommands.length; idx += 1) {
            const cmd = validCommands[idx];
            const actionTrigger = cmd.action === 'HELP' ? 'PAYMENT_REQUEST' : cmd.action;
            const cmdCurrency = resolveLocalCurrencyCode({
              profileCurrency: profile.default_currency,
              phoneDigits: cmd.target_phone || owner,
            });
            const task = await createCustomerFollowup(device.user_id, {
              device_id: device.id,
              trigger_type: actionTrigger,
              customer_name: '',
              customer_contact: cmd.target_phone,
              order_id: cmd.order_id,
              product_name: cmd.note,
              amount_display: formatAmountWithCurrency(cmd.amount_display, cmdCurrency),
              currency_code: cmdCurrency,
              status: 'SCHEDULED',
            });
            const suffix = validCommands.length === 1 ? `owner-send:${id}` : `owner-send:${id}:${idx}`;
            const result = await dispatchFollowupTaskMessage({
              userId: device.user_id,
              taskId: task.id,
              idempotencyKey: deliveryKey(deviceId, suffix),
            });
            if (result.dispatched) {
              sentCount += 1;
              sentSummary.push(`+${cmd.target_phone}`);
              sentRefs.push(task.id);
            }
          }
        } catch (error) {
          const reason = error instanceof Error ? error.message : '';
          if (reason === 'QUOTA_EXCEEDED' || reason === 'SUBSCRIPTION_INACTIVE') {
            return outcome(reason, true, sentCount > 0, false, false);
          }
          return { status: 502, body: { error: 'Owner delivery requires reconciliation' } };
        }

        if (profile.owner_send_self_receipt !== false) {
          if (validCommands.length === 1) {
            const single = validCommands[0];
            const actionTrigger = single.action === 'HELP' ? 'PAYMENT_REQUEST' : single.action;
            const label = OWNER_COMMAND_LABELS[actionTrigger];
            await sendSelfMessage(
              sentCount > 0
                ? `✅ ${label} sent to +${single.target_phone}${sentRefs[0] ? `\n• Ref: ${formatShortTaskRef(sentRefs[0])} · UUID: ${sentRefs[0]}` : ''}`
                : `⚠️ ${label} saved. Delivery is unconfirmed. Verify the chat before resending from Orders & Payments.`
            );
          } else {
            await sendSelfMessage(
              sentCount > 0
                ? `✅ Sent ${sentCount}/${validCommands.length} customer requests (${sentSummary.join(', ')})`
                : '⚠️ Saved requests. Delivery is unconfirmed — check your WhatsApp connection.'
            );
          }
        }

        return outcome(
          sentCount > 0 ? 'OWNER_CUSTOMER_SENT' : 'OWNER_DELIVERY_UNCONFIRMED',
          true,
          sentCount > 0
        );
      });
    } catch {
      return { status: 502, body: { error: 'Owner command requires reconciliation' } };
    }
}

export function registerOwnerCommandRoutes(app: Express) {
  app.post('/api/internal/n8n/owner-command', internalSecretMiddleware, async (req, res) => {
    const result = await handleNormalizedOwnerCommand((req.body || {}) as Record<string, unknown>);
    return res.status(result.status).json(result.body);
  });
}
