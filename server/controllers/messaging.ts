import { selectionFormat } from '../services/voiceMenu';
import express from 'express';
import { processInbound } from '../services/inbound';
import { INBOUND_QUEUE_ENABLED } from '../services/queueWorker';
import { enqueueInboundJob, deviceJobSnapshot, listUnresolvedJobs, listUnresolvedInboundDeliveries, listDeviceInboundDeliveries, consumeMessageQuota, findChannelWithSecretsBySlug, findUserDevice, getSubscriptionByUserId, updateDeviceConnection } from '../db';
import { currentTraceparent, trackedFetch } from '../telemetry';
import { validAudioPath } from '../voiceReply.mjs';
import { verifyGowaWebhook, normalizeGowaWebhook, dispatchToN8n } from '../gowaWebhook.mjs';
import { checkGowaDeviceStatus } from '../gowaClient';
import { extractOwnerPhoneFromDeviceJid, syncSingleDeviceWithGowa } from '../services/gowaStatusSync';
import { composeAffectiveScenarioReply, type BotResponseLanguage, type BusinessMode } from '../../src/lib/affectiveEngine';
import { type SupportedCurrencyCode } from '../../src/lib/geoCurrency';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';
import { INTERNAL_N8N_SECRET, GOWA_BASE_URL, GOWA_WEBHOOK_SECRET, INBOUND_RELAY_MODE, ACTIVE_INBOUND_RELAY_URL, OWNER_COMMANDS_ENABLED, SELF_KEYWORD_REPLIES_ENABLED, getGowaContext, type AuthedRequest, type RawBodyRequest, authMiddleware, adminMiddleware, internalSecretMiddleware, resolveRequestCurrency } from '../runtime';
import { handleNormalizedOwnerCommand, type HandlerResult } from './ownerCommands';
import { getTenantPrivacyStatus, recordOwnerTakeover } from '../services/privacyStateStore';

export async function handleNormalizedInboundMessage(
  body: Record<string, unknown>,
  currency: SupportedCurrencyCode
): Promise<HandlerResult> {
  const device = String(body?.gowa_device_id || '').trim();
  const sender = String(body?.sender_phone || '').trim();
  const message = String(body?.message_text || '').trim();
  const id = String(body?.message_id || '').trim();
  const audioPath = body?.audio_path;
  const audioOnly = body?.audio_only === true;
  const selectionId = body?.selection_id;
  const quotedMessageId =
    typeof body?.quoted_message_id === 'string'
      ? body.quoted_message_id.trim().slice(0, 200)
      : '';
  const senderLid =
    typeof body?.sender_lid === 'string' && /^\d{5,20}@lid$/.test(body.sender_lid.trim())
      ? body.sender_lid.trim()
      : '';
  if ((body?.audio_only !== undefined && !audioOnly) ||
      (selectionId !== undefined && (typeof selectionId !== 'string' || !selectionFormat.test(selectionId))) ||
      [!!message, audioOnly, audioPath !== undefined, selectionId !== undefined].filter(Boolean).length !== 1)
    return { status: 400, body: { error: 'Invalid message variant' } };
  const voice = audioPath !== undefined;
  if (voice && (message || !validAudioPath(audioPath))) return { status: 400, body: { error: 'Invalid voice message' } };
  if (!device || device.length > 100 || !/^(?:\+?\d{5,15}|\d{5,20}@lid)$/.test(sender) || message.length > 1000 || !id || id.length > 200)
    return { status: 400, body: { error: 'Invalid inbound message' } };
  if (!GOWA_BASE_URL) return { status: 503, body: { error: 'GOWA unavailable' } };

  const payload = {
    device,
    id,
    sender,
    message,
    ...(voice ? { audioPath: audioPath as string } : {}),
    ...(audioOnly ? { audioOnly } : {}),
    ...(selectionId ? { selectionId: selectionId as string } : {}),
    ...(quotedMessageId ? { quotedMessageId } : {}),
    ...(senderLid ? { senderLid } : {}),
    currency,
    traceparent: currentTraceparent(),
  };
  if (!INBOUND_QUEUE_ENABLED) {
    const result = await processInbound(payload);
    return { status: result.status, body: result.body as Record<string, unknown> };
  }
  try {
    const job = await enqueueInboundJob(payload);
    if (job.state === 'UNKNOWN') return { status: 404, body: { error: 'Unknown WhatsApp device' } };
    if (job.state === 'FULL') return { status: 503, body: { error: 'Inbound queue capacity exceeded' } };
    if (job.state === 'SENT' || job.state === 'SKIPPED') return { status: 200, body: { sent: job.state === 'SENT', deduplicated: true } };
    if (job.state === 'REVIEW' || job.state === 'PROCESSING' || job.state === 'SENDING') return { status: 409, body: { error: 'Delivery requires reconciliation' } };
    return { status: 202, body: { queued: true, sent: false, deduplicated: job.duplicate } };
  } catch {
    return { status: 503, body: { error: 'Queue unavailable' } };
  }
}

export function registerMessagingRoutes(app: express.Express) {
  app.get('/api/admin/delivery-review', authMiddleware, adminMiddleware, async (_req, res) => {
    try { return res.json({deliveries:await listUnresolvedInboundDeliveries(),jobs:await listUnresolvedJobs()}); }
    catch { return res.status(503).json({error:'Delivery review unavailable'}); }
  });

  app.get('/api/devices/:deviceId/inbound-deliveries', authMiddleware, async (req: AuthedRequest,res) => {
    try {
      const rawDevice=await findUserDevice(req.params.deviceId,req.user!.id);
      if (!rawDevice || rawDevice.channel_type!=='WHATSAPP_GOWA') return res.status(404).json({error:'WhatsApp device not found'});
      const device = await syncSingleDeviceWithGowa(rawDevice, {
        gowaEnabled: Boolean(GOWA_BASE_URL),
        checkStatus: (gowaDeviceId, currentPhone) =>
          checkGowaDeviceStatus(getGowaContext(), gowaDeviceId, currentPhone),
        updateConnection: updateDeviceConnection,
      });
      const sub=await getSubscriptionByUserId(req.user!.id);
      return res.json({bot_active:device.bot_active,connection_status:device.connection_status,
        keyword_count:device.keyword_rules.length,subscription_status:sub?.status,
        quota_remaining:sub?Math.max(0,sub.monthly_message_limit-sub.messages_used_this_cycle):0,
        deliveries:await listDeviceInboundDeliveries(device.gowa_device_id),jobs:await deviceJobSnapshot(device.gowa_device_id)});
    } catch { return res.status(503).json({error:'Inbound diagnostics unavailable'}); }
  });

  // GOWA sends signed v10 webhooks here; authenticate raw bytes before routing directly, via Node-RED, or via n8n.
  app.post('/api/webhooks/gowa/inbound', async (req: RawBodyRequest, res) => {
    if (!GOWA_WEBHOOK_SECRET || (INBOUND_RELAY_MODE !== 'direct' && !ACTIVE_INBOUND_RELAY_URL)) return res.status(503).json({error:'Inbound integration unavailable'});
    if (!verifyGowaWebhook(req.rawBody, req.headers, GOWA_WEBHOOK_SECRET)) return res.status(401).json({error:'Invalid GOWA signature'});
    const event = normalizeGowaWebhook(req.body,true,OWNER_COMMANDS_ENABLED,SELF_KEYWORD_REPLIES_ENABLED);
    if (event.kind === 'ignored') {
      // Even when normalizeGowaWebhook ignores manual outgoing replies to customers,
      // record an owner-takeover pause so the bot never responds over the owner.
      const p = (req.body as Record<string, any>)?.payload;
      const devId = typeof req.body?.device_id === 'string' ? req.body.device_id.trim() : '';
      if (
        devId &&
        p &&
        p.is_from_me === true &&
        p.source !== 'api' &&
        req.body?.source !== 'api' &&
        typeof p.chat_id === 'string' &&
        typeof req.body?.device_jid === 'string'
      ) {
        const jidDigits = (j: string) => {
          const m = /^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/i.exec(j.trim());
          return m ? m[1] : '';
        };
        const ownerUser = jidDigits(req.body.device_jid);
        const chatUser = jidDigits(p.chat_id);
        if (ownerUser && chatUser && ownerUser !== chatUser) {
          findChannelWithSecretsBySlug(devId)
            .then((found) => {
              if (!found?.device?.user_id) return;
              const status = getTenantPrivacyStatus(`user:${found.device.user_id}`);
              if (status.autoPauseOnOwnerReply) {
                recordOwnerTakeover(`user:${found.device.user_id}`, devId, chatUser, {
                  reason: 'owner_replied',
                });
              }
            })
            .catch(() => {});
        }
      }
      return res.json({ignored:true});
    }
    if (event.kind !== 'message' && event.kind !== 'owner') return res.status(400).json({error:'Invalid GOWA message'});
    const webhookDeviceId = typeof req.body?.device_id === 'string' ? req.body.device_id.trim() : '';
    if (webhookDeviceId) {
      const ownerPhone = extractOwnerPhoneFromDeviceJid(req.body?.device_jid);
      await findChannelWithSecretsBySlug(webhookDeviceId)
        .then(async (found) => {
          if (
            found?.device.channel_type === 'WHATSAPP_GOWA' &&
            (found.device.connection_status !== 'CONNECTED' ||
              (ownerPhone && ownerPhone !== found.device.phone_number))
          ) {
            await updateDeviceConnection(found.device.id, 'CONNECTED', ownerPhone);
          }
        })
        .catch(() => {});
    }
    if (INBOUND_RELAY_MODE === 'direct') {
      try {
        const direct =
          event.kind === 'owner'
            ? await handleNormalizedOwnerCommand(event.body as Record<string, unknown>)
            : await handleNormalizedInboundMessage(
                event.body as Record<string, unknown>,
                resolveRequestCurrency(req)
              );
        return res.status(direct.status).json(direct.body);
      } catch {
        return res.status(502).json({ error: 'Direct inbound execution not confirmed' });
      }
    }
    try {
      const span = INBOUND_RELAY_MODE === 'nodered' ? 'nodered_dispatch' : 'n8n_dispatch';
      const result = await dispatchToN8n(ACTIVE_INBOUND_RELAY_URL, INTERNAL_N8N_SECRET, event.body, trackedFetch(span));
      return res.status(result.queued ? 202 : 200).json(result);
    } catch {
      const relayLabel = INBOUND_RELAY_MODE === 'nodered' ? 'Node-RED' : 'n8n';
      return res.status(502).json({ error: `${relayLabel} delivery execution not confirmed` });
    }
  });

  app.post('/api/internal/n8n/process-and-send', internalSecretMiddleware, async (req, res) => {
    const result = await handleNormalizedInboundMessage(
      (req.body || {}) as Record<string, unknown>,
      resolveRequestCurrency(req)
    );
    return res.status(result.status).json(result.body);
  });

  app.post('/api/internal/n8n/authorize-and-reply', internalSecretMiddleware, async (req, res) => {
    const gowaDeviceId = String(req.body?.gowa_device_id || '').trim().slice(0, 100);
    const senderPhone = String(req.body?.sender_phone || '').trim().slice(0, 40);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);
    const idempotencyKey = String(
      req.headers['x-idempotency-key'] || req.body?.message_id || req.body?.idempotency_key || ''
    ).trim();

    if (!gowaDeviceId || !senderPhone || !idempotencyKey) {
      return res.status(400).json({ error: 'gowa_device_id, sender_phone and message id are required' });
    }

    try {
      const result = await consumeMessageQuota(
        gowaDeviceId,
        senderPhone,
        messageText,
        idempotencyKey || undefined
      );

      if (!result.allowed) {
        const statusCode = result.reason === 'QUOTA_EXCEEDED' ? 429 : 200;
        return res.status(statusCode).json({
          allowed: false,
          reason: result.reason,
          deduplicated: Boolean(result.deduplicated),
          remaining_quota: result.remaining_quota ?? 0,
        });
      }

      const businessMode: BusinessMode = result.business_mode || 'general';
      const responseLanguage: BotResponseLanguage = result.response_language || 'auto';
      const interactiveEnabled = result.interactive_buttons !== false;
      const intelligent = matchKeywordIntelligent(messageText, result.keyword_rules || []);
      const baseReply = result.matched_rule?.reply || result.welcome_message || '';
      const scenario = composeAffectiveScenarioReply({
        incomingText: messageText,
        baseReply,
        rules: result.keyword_rules || [],
        businessMode,
        responseLanguage,
        interactiveButtonsEnabled: interactiveEnabled,
        regionalCurrency: resolveRequestCurrency(req),
      });

      return res.json({
        allowed: true,
        deduplicated: Boolean(result.deduplicated),
        plan_code: result.plan_code,
        ai_enabled: result.ai_enabled,
        welcome_message: result.welcome_message,
        system_prompt: result.system_prompt,
        keyword_rules: result.keyword_rules,
        matched_rule: result.matched_rule,
        matched_algorithm: intelligent.algorithm,
        matched_confidence: intelligent.confidence,
        matched_reason: intelligent.matchEvidence?.reasonSummary || null,
        adapted_reply_text: baseReply ? scenario.replyText : '',
        affective_analysis: scenario.analysis,
        interactive_options: scenario.interactiveOptions,
        business_mode: businessMode,
        response_language: responseLanguage,
        remaining_quota: result.remaining_quota,
        monthly_message_limit: result.monthly_message_limit,
        messages_used_this_cycle: result.messages_used_this_cycle,
      });
    } catch (err) {
      console.error('Internal n8n authorize error:', err);
      return res.status(500).json({ error: 'Internal quota check failed' });
    }
  });


}
