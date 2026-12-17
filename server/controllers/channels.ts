import { executeChannelReply } from '../services/replies';
import 'dotenv/config';
import express from 'express';
import { findChannelWithSecretsBySlug } from '../db';
import { constantTimeEqualStrings } from '../crypto';
import { extractInstagramEvents, extractTelegramUpdate, isOriginAllowed, verifyInstagramSignature } from '../../src/lib/channelHelpers';

import { type RawBodyRequest, widgetRateLimitMiddleware, resolveRequestCurrency, getWidgetScriptSource } from '../runtime';

export function registerChannelsRoutes(app: express.Express) {
  app.post('/api/webhooks/telegram/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'TELEGRAM') {
        return res.status(404).json({ error: 'Telegram channel not found' });
      }

      const expectedSecret = found.secrets.telegram_webhook_secret?.trim() || '';
      if (expectedSecret) {
        const providedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
        if (!constantTimeEqualStrings(expectedSecret, providedSecret)) {
          return res.status(401).json({ error: 'Invalid Telegram webhook secret token' });
        }
      }

      const update = extractTelegramUpdate(req.body);
      if (!update) {
        return res.json({ ok: true, ignored: true });
      }

      const reply = await executeChannelReply({
        gowaDeviceId: found.device.gowa_device_id,
        senderPhone: update.senderLabel,
        messageText: update.text,
        idempotencyKey: `tg:${slug}:${update.updateId}`,
        regionalCurrency: resolveRequestCurrency(req),
      });

      let dispatched = false;
      if (reply.allowed && reply.reply_text && found.secrets.telegram_bot_token?.trim()) {
        try {
          const inlineKeyboard =
            reply.interactive_options.length > 0
              ? {
                  reply_markup: {
                    inline_keyboard: [
                      reply.interactive_options.map((opt) => ({
                        text: opt.label,
                        callback_data: opt.payload.slice(0, 64),
                      })),
                    ],
                  },
                }
              : {};
          const tgResp = await fetch(
            `https://api.telegram.org/bot${found.secrets.telegram_bot_token.trim()}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: update.chatId,
                text: reply.reply_text,
                ...inlineKeyboard,
              }),
              signal: AbortSignal.timeout(8000),
            }
          );
          dispatched = tgResp.ok;
        } catch (err) {
          console.warn('Telegram outbound dispatch warning:', err);
        }
      }

      return res.json({
        ok: true,
        allowed: reply.allowed,
        dispatched,
        ...(reply.allowed
          ? {
              route_used: reply.route_used,
              reply_text: reply.reply_text,
              affective_analysis: reply.affective_analysis,
              interactive_options: reply.interactive_options,
              remaining_quota: reply.remaining_quota,
            }
          : { reason: reply.reason, remaining_quota: reply.remaining_quota }),
      });
    } catch (err) {
      console.error('Telegram webhook error:', err);
      return res.status(500).json({ error: 'Failed to process Telegram webhook' });
    }
  });

  app.get('/api/webhooks/instagram/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'INSTAGRAM') {
        return res.status(404).send('Instagram channel not found');
      }

      const mode = String(req.query['hub.mode'] || '');
      const verifyToken = String(req.query['hub.verify_token'] || '');
      const challenge = String(req.query['hub.challenge'] || '');
      const expectedVerifyToken = found.secrets.instagram_verify_token?.trim() || '';

      if (
        mode === 'subscribe' &&
        expectedVerifyToken &&
        constantTimeEqualStrings(expectedVerifyToken, verifyToken)
      ) {
        return res.status(200).send(challenge);
      }
      return res.status(403).send('Verification failed');
    } catch (err) {
      console.error('Instagram verify error:', err);
      return res.status(500).send('Verification error');
    }
  });

  app.post('/api/webhooks/instagram/:slug', async (req: RawBodyRequest, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'INSTAGRAM') {
        return res.status(404).json({ error: 'Instagram channel not found' });
      }

      const appSecret = found.secrets.instagram_app_secret?.trim() || '';
      if (appSecret) {
        const sigHeader = String(req.headers['x-hub-signature-256'] || '');
        const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
        if (!verifyInstagramSignature(rawBody, sigHeader, appSecret)) {
          return res.status(401).json({ error: 'Invalid Instagram webhook signature' });
        }
      }

      const events = extractInstagramEvents(req.body);
      const results: Array<{
        sender_id: string;
        allowed: boolean;
        route_used?: string;
        reason?: string;
        dispatched: boolean;
      }> = [];

      for (const evt of events) {
        const reply = await executeChannelReply({
          gowaDeviceId: found.device.gowa_device_id,
          senderPhone: `ig:${evt.senderId}`,
          messageText: evt.text,
          idempotencyKey: `ig:${slug}:${evt.messageId}`,
          regionalCurrency: resolveRequestCurrency(req),
        });

        let dispatched = false;
        if (reply.allowed && reply.reply_text && found.secrets.instagram_access_token?.trim()) {
          try {
            const quickReplies =
              reply.interactive_options.length > 0
                ? {
                    quick_replies: reply.interactive_options.map((opt) => ({
                      content_type: 'text',
                      title: opt.label.slice(0, 20),
                      payload: opt.payload.slice(0, 200),
                    })),
                  }
                : {};
            const igResp = await fetch('https://graph.facebook.com/v21.0/me/messages', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${found.secrets.instagram_access_token.trim()}`,
              },
              body: JSON.stringify({
                recipient: { id: evt.senderId },
                message: { text: reply.reply_text, ...quickReplies },
              }),
              signal: AbortSignal.timeout(8000),
            });
            dispatched = igResp.ok;
          } catch (err) {
            console.warn('Instagram outbound dispatch warning:', err);
          }
        }

        results.push({
          sender_id: evt.senderId,
          allowed: reply.allowed,
          route_used: reply.allowed ? reply.route_used : undefined,
          reason: !reply.allowed ? reply.reason : undefined,
          dispatched,
        });
      }

      return res.json({ ok: true, processed: results.length, results });
    } catch (err) {
      console.error('Instagram webhook error:', err);
      return res.status(500).json({ error: 'Failed to process Instagram webhook' });
    }
  });

  app.get('/widget.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('application/javascript').send(getWidgetScriptSource());
  });

  app.options(['/api/widget/:slug/info', '/api/widget/:slug/message'], async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    const found = await findChannelWithSecretsBySlug(slug);
    if (!found || found.device.channel_type !== 'WEB_WIDGET') {
      return res.status(404).end();
    }
    const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
    if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
      return res.status(403).end();
    }
    res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(204).end();
  });

  app.get('/api/widget/:slug/info', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'WEB_WIDGET') {
        return res.status(404).json({ error: 'Web widget channel not found' });
      }
      const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
      if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
        return res.status(403).json({ error: 'Origin not allowlisted for this widget' });
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
      res.setHeader('Vary', 'Origin');
      return res.json({
        channel: found.device.gowa_device_id,
        title: found.device.channel_summary.widget_title,
        greeting: found.device.channel_summary.widget_greeting,
        bot_active: found.device.bot_active,
        status: found.device.connection_status,
      });
    } catch (err) {
      console.error('Widget info error:', err);
      return res.status(500).json({ error: 'Failed to load chat widget configuration' });
    }
  });

  app.post('/api/widget/:slug/message', widgetRateLimitMiddleware, async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    const sessionId = String(req.body?.session_id || 'visitor').trim().slice(0, 48) || 'visitor';
    const clientMsgId = String(req.body?.client_msg_id || '').trim().slice(0, 64);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);

    if (!messageText) {
      return res.status(400).json({ error: 'Message text is required.' });
    }

    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'WEB_WIDGET') {
        return res.status(404).json({ error: 'Web widget channel not found' });
      }

      const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
      if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
        return res.status(403).json({ error: 'Origin not allowlisted for this widget' });
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
      res.setHeader('Vary', 'Origin');

      const regionalCurrency = resolveRequestCurrency(req);
      const result = await executeChannelReply({
        gowaDeviceId: found.device.gowa_device_id,
        senderPhone: `web:${sessionId}`,
        messageText,
        idempotencyKey: clientMsgId ? `web:${slug}:${sessionId}:${clientMsgId}` : undefined,
        regionalCurrency,
      });

      if (!result.allowed) {
        if (result.reason === 'NO_MATCHING_RULE') {
          return res.json({
            allowed: false,
            reason: 'NO_MATCHING_RULE',
            route_used: 'none',
            reply_text: 'Thanks for reaching out! Choose a quick option below or ask about pricing, hours, or tracking.',
            affective_analysis: result.affective_analysis,
            interactive_options: [],
            remaining_quota: result.remaining_quota,
          });
        }
        const statusCode = result.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        return res.status(statusCode).json({
          allowed: false,
          reason: result.reason,
          error:
            result.reason === 'QUOTA_EXCEEDED'
              ? 'This business has reached its monthly chat reply limit.'
              : 'Auto-replies are paused right now. Please try again shortly.',
          remaining_quota: result.remaining_quota,
        });
      }

      return res.json({
        allowed: true,
        deduplicated: result.deduplicated,
        route_used: result.route_used,
        matched_trigger: result.matched_trigger,
        reply_text: result.reply_text || 'Message received.',
        affective_analysis: result.affective_analysis,
        interactive_options: result.interactive_options,
        payment_qr_url: result.payment_qr_url || null,
        remaining_quota: result.remaining_quota,
      });
    } catch (err) {
      console.error('Widget message error:', err);
      return res.status(500).json({ error: 'Failed to process web chat message' });
    }
  });


}
