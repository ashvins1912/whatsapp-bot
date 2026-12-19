import { isValidAssistantTone, isVoiceMode } from '../../src/lib/channelMeta';
import { DEFAULT_ASSISTANT_PERSONA } from '../../src/lib/conversationalAssistant';
import { VOICE_ENABLED } from '../runtime';
import { executeChannelReply } from '../services/replies';
import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import QRCode from 'qrcode';
import { countUserDevices, createDeviceRecord, deleteDeviceRecord, findChannelWithSecretsBySlug, findUserDevice, getSubscriptionByUserId, listMessageLogs, listUserDevices, recordSecurityEvent, updateDeviceConfig, updateDeviceConnection } from '../db';
import { checkGowaDeviceStatus, clearGowaQrCache, ensureGowaDeviceRegistered, fetchGowaQrOrStatus, logoutAndDeleteGowaDevice, MIN_QR_HOLD_SECONDS, requestGowaPairingCode } from '../gowaClient';
import { canAddDevice, isValidChannelType, sanitizeGowaDeviceId, validateDeviceConfigForPlan, type ChannelType, type KeywordRule } from '../../src/lib/quotaRules';
import { type ChannelCredentialsConfig } from '../../src/lib/channelHelpers';
import { isValidUuid } from '../../src/lib/securityRules';
import { isValidBotResponseLanguage, isValidBusinessMode } from '../../src/lib/affectiveEngine';

import { GOWA_BASE_URL, type AuthedRequest, sandboxPairedDevices, getIpHash, getGowaContext, authMiddleware, resolveRequestCurrency } from '../runtime';
import { syncDeviceListWithGowa, syncSingleDeviceWithGowa } from '../services/gowaStatusSync';

function getGowaStatusSyncDeps() {
  return {
    gowaEnabled: Boolean(GOWA_BASE_URL),
    checkStatus: (gowaDeviceId: string, currentPhone: string | null) =>
      checkGowaDeviceStatus(getGowaContext(), gowaDeviceId, currentPhone),
    updateConnection: updateDeviceConnection,
    onUnlinked: (gowaDeviceId: string) => clearGowaQrCache(gowaDeviceId),
  };
}

export function registerDevicesRoutes(app: express.Express) {
  app.get('/api/devices', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const devices = await listUserDevices(req.user!.id);
      const syncedDevices = await syncDeviceListWithGowa(devices, getGowaStatusSyncDeps());
      return res.json({ devices: syncedDevices, gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox' });
    } catch (err) {
      console.error('List devices error:', err);
      return res.status(500).json({ error: 'Failed to load WhatsApp devices' });
    }
  });

  app.post('/api/devices/create', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub || sub.status !== 'ACTIVE') {
        return res.status(402).json({ error: 'Active subscription required to register channels.' });
      }

      const rawType = String(req.body?.channel_type || 'WHATSAPP_GOWA').toUpperCase();
      if (!isValidChannelType(rawType)) {
        return res.status(400).json({ error: 'Unsupported channel_type.' });
      }
      const channelType: ChannelType = rawType;

      const currentCount = await countUserDevices(req.user!.id);
      if (!canAddDevice(currentCount, sub.max_devices)) {
        return res.status(402).json({
          error: `Channel limit reached (${currentCount}/${sub.max_devices}). Upgrade your plan to add another bot channel.`,
          code: 'DEVICE_LIMIT_EXCEEDED',
        });
      }

      const defaultPrefix =
        channelType === 'TELEGRAM'
          ? 'tg'
          : channelType === 'INSTAGRAM'
            ? 'ig'
            : channelType === 'WEB_WIDGET'
              ? 'web'
              : 'wa';

      const slug = sanitizeGowaDeviceId(String(req.body?.label || defaultPrefix)) || defaultPrefix;
      const gowaDeviceId = `${slug}-${crypto.randomBytes(3).toString('hex')}`;

      if (channelType === 'WHATSAPP_GOWA' && GOWA_BASE_URL) {
        await ensureGowaDeviceRegistered(getGowaContext(), gowaDeviceId);
      }

      const initialStatus =
        channelType === 'WHATSAPP_GOWA'
          ? 'QR_READY'
          : channelType === 'WEB_WIDGET'
            ? 'CONNECTED'
            : 'DISCONNECTED';

      const initialBusinessMode = isValidBusinessMode(req.body?.business_mode)
        ? req.body.business_mode
        : 'general';
      const initialAssistantEnabled =
        typeof req.body?.assistant_enabled === 'boolean' ? req.body.assistant_enabled : true;
      const rawAssistantName =
        typeof req.body?.assistant_name === 'string' ? req.body.assistant_name.trim().slice(0, 40) : '';
      const initialAssistantName = rawAssistantName || DEFAULT_ASSISTANT_PERSONA.assistantName;
      const initialAssistantTone = isValidAssistantTone(req.body?.assistant_tone)
        ? req.body.assistant_tone
        : DEFAULT_ASSISTANT_PERSONA.tone;

      const initialConfig: ChannelCredentialsConfig = {
        business_mode: initialBusinessMode,
        assistant_enabled: initialAssistantEnabled,
        assistant_name: initialAssistantName,
        assistant_tone: initialAssistantTone,
        ...(channelType === 'WEB_WIDGET'
          ? {
              allowed_origins: '*',
              widget_title: 'RelayWA Support',
              widget_greeting: 'Hi! Ask a question or try a keyword like pricing.',
            }
          : {}),
      };

      const device = await createDeviceRecord(
        req.user!.id,
        gowaDeviceId,
        channelType,
        initialStatus,
        initialConfig
      );
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'DEVICE_CREATED',
        ipHash: getIpHash(req),
        detail: `Provisioned ${channelType} channel ${gowaDeviceId}.`,
      });

      return res.status(201).json({ device });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('Create device error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to register bot channel' });
    }
  });

  app.get('/api/devices/:deviceId/qr', authMiddleware, async (req: AuthedRequest, res) => {
    res.set('Cache-Control', 'no-store');
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
        const gowaState = await fetchGowaQrOrStatus(
          getGowaContext(),
          device.gowa_device_id,
          device.phone_number,
          { forceRefresh, minHoldSeconds: MIN_QR_HOLD_SECONDS }
        );

        if (
          gowaState.status !== device.connection_status ||
          (gowaState.phone_number && gowaState.phone_number !== device.phone_number)
        ) {
          await updateDeviceConnection(device.id, gowaState.status, gowaState.phone_number);
        }

        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: gowaState.status,
          phone_number: gowaState.phone_number,
          qr_link: gowaState.qr_link,
          qr_duration: gowaState.qr_duration,
          gowa_mode: 'live',
          ...(gowaState.qr_error ? { qr_error: gowaState.qr_error } : {}),
        });
      }

      const sandboxPaired = sandboxPairedDevices.get(device.gowa_device_id);
      if (sandboxPaired || device.connection_status === 'CONNECTED') {
        const phone = sandboxPaired?.phone || device.phone_number || '+14155550192';
        await updateDeviceConnection(device.id, 'CONNECTED', phone);
        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: 'CONNECTED',
          phone_number: phone,
          qr_link: null,
          qr_duration: 0,
          gowa_mode: 'sandbox',
        });
      }

      const qrPayload = `2@relaywa-gowa,${device.gowa_device_id},${crypto.randomBytes(8).toString('hex')}`;
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 240,
        margin: 2,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });

      return res.json({
        device_id: device.id,
        gowa_device_id: device.gowa_device_id,
        status: 'QR_READY',
        phone_number: null,
        qr_link: qrDataUrl,
        qr_duration: MIN_QR_HOLD_SECONDS,
        gowa_mode: 'sandbox',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('QR proxy error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to fetch QR code' });
    }
  });

  // Read-only connection status check (never resets active QR login handshake)
  app.get('/api/devices/:deviceId/status', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        const gowaState = await checkGowaDeviceStatus(
          getGowaContext(),
          device.gowa_device_id,
          device.phone_number
        );
        const shouldUnlink = gowaState.status === 'DISCONNECTED' || gowaState.unlinked === true;
        const nextPhone = shouldUnlink ? null : gowaState.phone_number ?? device.phone_number;
        if (shouldUnlink) {
          clearGowaQrCache(device.gowa_device_id);
        }
        if (
          gowaState.status !== device.connection_status ||
          (shouldUnlink
            ? device.phone_number !== null
            : Boolean(gowaState.phone_number && gowaState.phone_number !== device.phone_number))
        ) {
          await updateDeviceConnection(device.id, gowaState.status, nextPhone);
        }
        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: gowaState.status,
          phone_number: nextPhone,
          unlinked: shouldUnlink,
          gowa_mode: 'live',
        });
      }

      const sandboxPaired = sandboxPairedDevices.get(device.gowa_device_id);
      const isConnected = Boolean(sandboxPaired || device.connection_status === 'CONNECTED');
      const phone = sandboxPaired?.phone || device.phone_number || (isConnected ? '+14155550192' : null);
      return res.json({
        device_id: device.id,
        gowa_device_id: device.gowa_device_id,
        status: isConnected ? 'CONNECTED' : device.connection_status === 'DISCONNECTED' ? 'DISCONNECTED' : 'QR_READY',
        phone_number: isConnected ? phone : null,
        unlinked: !isConnected && device.connection_status === 'DISCONNECTED',
        gowa_mode: 'sandbox',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      return res.status(e.status || 502).json({ error: e.message || 'Failed to check device status' });
    }
  });

  // Explicit consistency check to reconcile a single WhatsApp device with GOWA
  app.post('/api/devices/:deviceId/sync-status', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }
      if (device.channel_type !== 'WHATSAPP_GOWA') {
        return res.json({ device, gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox', unlinked: false });
      }
      if (GOWA_BASE_URL) {
        const synced = await syncSingleDeviceWithGowa(device, getGowaStatusSyncDeps());
        return res.json({
          device: synced,
          gowa_mode: 'live',
          unlinked: synced.connection_status === 'DISCONNECTED',
        });
      }
      return res.json({
        device,
        gowa_mode: 'sandbox',
        unlinked: device.connection_status === 'DISCONNECTED',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      return res.status(e.status || 502).json({ error: e.message || 'Failed to sync device status' });
    }
  });

  // Alternative 8-digit phone pairing code login for WhatsApp
  app.post('/api/devices/:deviceId/login-code', authMiddleware, async (req: AuthedRequest, res) => {
    res.set('Cache-Control', 'no-store');
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    const phone = String(req.body?.phone || '').trim();
    if (!phone) {
      return res.status(400).json({ error: 'Phone number with country code is required' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        const result = await requestGowaPairingCode(getGowaContext(), device.gowa_device_id, phone);
        return res.json({
          device_id: device.id,
          pair_code: result.pair_code,
          reuse_seconds: result.reuse_seconds,
          gowa_mode: 'live',
        });
      }

      return res.json({
        device_id: device.id,
        pair_code: 'DEMO-4829',
        reuse_seconds: 120,
        gowa_mode: 'sandbox',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('Pairing code request failed', { status: e.status || 502 });
      return res.status(e.status || 502).json({ error: e.message || 'Failed to generate pairing code' });
    }
  });

  app.post('/api/devices/:deviceId/simulate-pair', authMiddleware, async (req: AuthedRequest, res) => {
    if (GOWA_BASE_URL) {
      return res.status(400).json({ error: 'Simulate pair is disabled when live GOWA_BASE_URL is configured.' });
    }
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }
      const suffix = String(Math.floor(1000 + Math.random() * 8999));
      const phone = `+1415555${suffix}`;
      sandboxPairedDevices.set(device.gowa_device_id, { phone });
      await updateDeviceConnection(device.id, 'CONNECTED', phone);
      const updated = await findUserDevice(device.id, req.user!.id);
      return res.json({ device: updated });
    } catch (err) {
      console.error('Simulate pair error:', err);
      return res.status(500).json({ error: 'Failed to pair device' });
    }
  });

  app.patch('/api/devices/:deviceId/config', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub) {
        return res.status(404).json({ error: 'Subscription not found' });
      }

      const botActive =
        typeof req.body?.bot_active === 'boolean' ? req.body.bot_active : device.bot_active;
      const systemPrompt =
        typeof req.body?.system_prompt === 'string'
          ? req.body.system_prompt.slice(0, 4000)
          : device.system_prompt;
      const welcomeMessage =
        typeof req.body?.welcome_message === 'string'
          ? req.body.welcome_message.slice(0, 1000)
          : device.welcome_message;
      const rawRules = Array.isArray(req.body?.keyword_rules)
        ? req.body.keyword_rules.slice(0, 50)
        : device.keyword_rules;

      const sanitizedRules: KeywordRule[] = rawRules
        .filter((r: unknown): r is Record<string, unknown> => typeof r === 'object' && r !== null)
        .map((r: Record<string, unknown>) => ({
          id: String(r.id || crypto.randomUUID()),
          trigger: String(r.trigger || '').trim().slice(0, 80),
          reply: String(r.reply || '').trim().slice(0, 1000),
          matchType: r.matchType === 'exact' ? 'exact' : 'contains',
        }))
        .filter((r: KeywordRule) => r.trigger.length > 0 && r.reply.length > 0);

      const validation = validateDeviceConfigForPlan(sub.plan_code, {
        system_prompt: systemPrompt,
        welcome_message: welcomeMessage,
      });

      if (!validation.valid) {
        return res.status(402).json({
          error: validation.reason,
          code: 'PLAN_FEATURE_LOCKED',
        });
      }

      const rawCreds =
        req.body?.channel_credentials && typeof req.body.channel_credentials === 'object'
          ? (req.body.channel_credentials as Record<string, unknown>)
          : undefined;

      if(rawCreds?.voice_mode!==undefined && (device.channel_type!=='WHATSAPP_GOWA' || !isVoiceMode(rawCreds.voice_mode))) {
        return res.status(400).json({error:'Invalid WhatsApp voice mode'});
      }
      if(rawCreds?.voice_mode==='vosk' && !VOICE_ENABLED) {
        return res.status(400).json({error:'Enable the optional voice service before selecting Vosk.'});
      }
      const channelCredentials: Partial<ChannelCredentialsConfig> | undefined = rawCreds
        ? {
            telegram_bot_token:
              typeof rawCreds.telegram_bot_token === 'string'
                ? rawCreds.telegram_bot_token.slice(0, 300)
                : undefined,
            telegram_webhook_secret:
              typeof rawCreds.telegram_webhook_secret === 'string'
                ? rawCreds.telegram_webhook_secret.slice(0, 300)
                : undefined,
            instagram_page_id:
              typeof rawCreds.instagram_page_id === 'string'
                ? rawCreds.instagram_page_id.slice(0, 120)
                : undefined,
            instagram_access_token:
              typeof rawCreds.instagram_access_token === 'string'
                ? rawCreds.instagram_access_token.slice(0, 500)
                : undefined,
            instagram_verify_token:
              typeof rawCreds.instagram_verify_token === 'string'
                ? rawCreds.instagram_verify_token.slice(0, 150)
                : undefined,
            instagram_app_secret:
              typeof rawCreds.instagram_app_secret === 'string'
                ? rawCreds.instagram_app_secret.slice(0, 300)
                : undefined,
            allowed_origins:
              typeof rawCreds.allowed_origins === 'string'
                ? rawCreds.allowed_origins.slice(0, 1000)
                : undefined,
            widget_title:
              typeof rawCreds.widget_title === 'string'
                ? rawCreds.widget_title.slice(0, 80)
                : undefined,
            widget_greeting:
              typeof rawCreds.widget_greeting === 'string'
                ? rawCreds.widget_greeting.slice(0, 240)
                : undefined,
            business_mode: isValidBusinessMode(rawCreds.business_mode) ? rawCreds.business_mode : undefined,
            response_language: isValidBotResponseLanguage(rawCreds.response_language)
              ? rawCreds.response_language
              : undefined,
            web_mic:device.channel_type==='WHATSAPP_GOWA' && typeof rawCreds.web_mic==='boolean'?rawCreds.web_mic:undefined,
            voice_mode:isVoiceMode(rawCreds.voice_mode)?rawCreds.voice_mode:undefined,
            interactive_buttons:
              typeof rawCreds.interactive_buttons === 'boolean' ? rawCreds.interactive_buttons : undefined,
            assistant_enabled:
              typeof rawCreds.assistant_enabled === 'boolean' ? rawCreds.assistant_enabled : undefined,
            assistant_name:
              typeof rawCreds.assistant_name === 'string'
                ? rawCreds.assistant_name.trim().slice(0, 40) || DEFAULT_ASSISTANT_PERSONA.assistantName
                : undefined,
            assistant_tone: isValidAssistantTone(rawCreds.assistant_tone)
              ? rawCreds.assistant_tone
              : undefined,
          }
        : undefined;

      let updated = await updateDeviceConfig(device.id, req.user!.id, {
        bot_active: botActive,
        welcome_message: welcomeMessage,
        system_prompt: systemPrompt,
        keyword_rules: sanitizedRules,
        channel_credentials: channelCredentials,
      });

      if (updated) {
        if (updated.channel_type === 'TELEGRAM' && updated.channel_summary.has_telegram_token) {
          await updateDeviceConnection(updated.id, 'CONNECTED', 'Telegram Bot');
          updated = await findUserDevice(updated.id, req.user!.id);
        } else if (
          updated.channel_type === 'INSTAGRAM' &&
          updated.channel_summary.has_instagram_token &&
          updated.channel_summary.instagram_page_id
        ) {
          await updateDeviceConnection(
            updated.id,
            'CONNECTED',
            `IG:${updated.channel_summary.instagram_page_id}`
          );
          updated = await findUserDevice(updated.id, req.user!.id);
        }
      }

      return res.json({ device: updated });
    } catch (err) {
      console.error('Device config update error:', err);
      return res.status(500).json({ error: 'Failed to save bot configuration' });
    }
  });

  app.post('/api/devices/:deviceId/telegram-webhook', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device || device.channel_type !== 'TELEGRAM') {
        return res.status(404).json({ error: 'Telegram bot channel not found' });
      }
      const found = await findChannelWithSecretsBySlug(device.gowa_device_id);
      const token = found?.secrets.telegram_bot_token?.trim() || '';
      if (!token) {
        return res.status(400).json({ error: 'Save your Telegram Bot Token first before syncing webhook.' });
      }

      const publicBase = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
      const proto = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      const hostBase = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`;
      const baseUrl = publicBase && publicBase !== 'MY_APP_URL' ? publicBase : hostBase;
      const webhookUrl = `${baseUrl}/api/webhooks/telegram/${encodeURIComponent(device.gowa_device_id)}`;

      if (!webhookUrl.startsWith('https://') || webhookUrl.includes('localhost') || webhookUrl.includes('127.0.0.1')) {
        return res.json({
          ok: true,
          registered: false,
          webhook_url: webhookUrl,
          message:
            'Telegram setWebhook requires a public HTTPS URL. Copy this webhook URL and click Sync once deployed on HTTPS.',
        });
      }

      const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          ...(found?.secrets.telegram_webhook_secret
            ? { secret_token: found.secrets.telegram_webhook_secret }
            : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const tgJson = (await tgRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!tgRes.ok || !tgJson.ok) {
        return res.status(502).json({
          error: tgJson.description || 'Telegram setWebhook failed',
          webhook_url: webhookUrl,
        });
      }

      return res.json({
        ok: true,
        registered: true,
        webhook_url: webhookUrl,
        message: 'Telegram webhook registered with Bot API.',
      });
    } catch (err) {
      console.error('Telegram setWebhook error:', err);
      return res.status(500).json({ error: 'Failed to sync Telegram webhook' });
    }
  });

  app.delete('/api/devices/:deviceId', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        await logoutAndDeleteGowaDevice(getGowaContext(), device.gowa_device_id);
      } else {
        sandboxPairedDevices.delete(device.gowa_device_id);
      }

      await deleteDeviceRecord(device.id, req.user!.id);
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'DEVICE_DELETED',
        ipHash: getIpHash(req),
        detail: `Removed GOWA device ${device.gowa_device_id}.`,
      });

      return res.json({ deleted: true, id: device.id });
    } catch (err) {
      console.error('Delete device error:', err);
      return res.status(500).json({ error: 'Failed to remove device' });
    }
  });

  app.get('/api/logs', authMiddleware, async (req: AuthedRequest, res) => {
    res.set('Cache-Control','private, no-store');
    try {
      const logs = await listMessageLogs(req.user!.id, 100);
      return res.json({ logs });
    } catch (err) {
      console.error('Logs error:', err);
      return res.status(500).json({ error: 'Failed to load message logs' });
    }
  });

  app.post('/api/devices/:deviceId/test-webhook', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    const senderPhone = String(req.body?.sender_phone || '+14155550133').trim().slice(0, 32);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);
    const idempotencyKey = String(
      req.headers['x-idempotency-key'] || req.body?.idempotency_key || req.body?.message_id || ''
    ).trim();

    if (!messageText) {
      return res.status(400).json({ error: 'Incoming message text is required.' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      const regionalCurrency = resolveRequestCurrency(req);
      const result = await executeChannelReply({
        gowaDeviceId: device.gowa_device_id,
        senderPhone,
        messageText,
        idempotencyKey: idempotencyKey || undefined,
        regionalCurrency,
      });

      if (!result.allowed) {
        if (result.reason === 'NO_MATCHING_RULE') {
          return res.json({
            allowed: false,
            reason: 'NO_MATCHING_RULE',
            route_used: 'none',
            matched_trigger: null,
            reply_text: 'No saved keyword matched yet (0 replies used). Add a keyword rule or upgrade to Pro for Smart AI replies.',
            affective_analysis: result.affective_analysis,
            interactive_options: [],
            remaining_quota: result.remaining_quota,
          });
        }
        const status = result.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        const reasonMessage =
          result.reason === 'QUOTA_EXCEEDED'
            ? 'Monthly reply limit reached. Request a higher plan to resume automated replies.'
            : result.reason === 'BOT_INACTIVE'
              ? 'Auto-replies are paused for this channel. Turn Bot ON to reply to customers.'
              : 'Your plan is not active for this channel.';
        return res.status(status).json({
          allowed: false,
          reason: result.reason,
          error: reasonMessage,
          code: result.reason,
          affective_analysis: result.affective_analysis,
          remaining_quota: result.remaining_quota,
        });
      }

      return res.json({
        allowed: true,
        deduplicated: result.deduplicated,
        route_used: result.route_used,
        matched_trigger: result.matched_trigger,
        reply_text: result.reply_text || 'No saved keyword matched yet (Smart AI is included on Pro and Business).',
        affective_analysis: result.affective_analysis,
        interactive_options: result.interactive_options,
        payment_qr_url: result.payment_qr_url || null,
        remaining_quota: result.remaining_quota,
        messages_used_this_cycle: result.messages_used_this_cycle,
        monthly_message_limit: result.monthly_message_limit,
      });
    } catch (err) {
      console.error('Test webhook error:', err);
      return res.status(500).json({ error: 'Could not run the live reply test right now' });
    }
  });


}
