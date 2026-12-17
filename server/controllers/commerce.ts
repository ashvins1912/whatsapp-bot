import 'dotenv/config';
import express from 'express';
import { createCustomerFollowup, deleteCustomerFollowup, findChannelWithSecretsBySlug, findCustomerFollowupById, findUserDevice, getPaymentProfile, listCustomerFollowups, listFollowupRules, reserveOutboundFollowupQuota, recordOutboundFollowupResult, updateCustomerFollowupStatus, upsertFollowupRule, upsertPaymentProfile } from '../db';
import { constantTimeEqualStrings } from '../crypto';
import { sendGowaTextMessage } from '../gowaClient';
import { isValidUuid } from '../../src/lib/securityRules';
import { formatPaymentInstructionsText, isSafeHttpUrl, isValidFollowupStatus, isValidFollowupTrigger, isValidQrImageDataUrl, normalizeEcommerceWebhookPayload, renderFollowupTemplate, sanitizePaymentProfile, type PaymentModeKey } from '../../src/lib/commerceFollowup';

import { GOWA_BASE_URL, type AuthedRequest, getGowaContext, authMiddleware } from '../runtime';

export async function dispatchFollowupTaskMessage(params: {
    userId: string;
    taskId: string;
    idempotencyKey?: string;
  }): Promise<{
    task: Awaited<ReturnType<typeof findCustomerFollowupById>>;
    rendered_message: string;
    dispatched: boolean;
    qr_included: boolean;
    remaining_quota: number;
  }> {
    const task = await findCustomerFollowupById(params.taskId, params.userId);
    if (!task) {
      throw new Error('TASK_NOT_FOUND');
    }

    const [profile, rules, device] = await Promise.all([
      getPaymentProfile(params.userId),
      listFollowupRules(params.userId),
      findUserDevice(task.device_id, params.userId),
    ]);

    const matchingRule = rules.find((r) => r.trigger_type === task.trigger_type);
    const shouldIncludePayment =
      task.trigger_type === 'PAYMENT_REQUEST' ||
      Boolean(matchingRule?.include_payment_modes) ||
      task.selected_payment_modes.length > 0 ||
      Boolean(task.custom_payment_link) ||
      Boolean(task.custom_qr_data_url);

    const paymentInstructions = shouldIncludePayment
      ? formatPaymentInstructionsText(profile, {
          custom_payment_link: task.custom_payment_link || undefined,
          custom_qr_data_url: task.custom_qr_data_url || undefined,
          custom_payment_note: task.custom_payment_note || undefined,
          selected_payment_modes:
            task.selected_payment_modes.length > 0 ? task.selected_payment_modes : undefined,
        })
      : '';

    const rendered = renderFollowupTemplate({
      template: matchingRule?.message_template || 'Hi {customer}, update for order #{order_id} ({product}).',
      customerName: task.customer_name,
      orderId: task.order_id,
      productName: task.product_name,
      amountDisplay: task.amount_display,
      paymentInstructions,
    });

    if (!device || device.connection_status !== 'CONNECTED') throw new Error('DEVICE_NOT_CONNECTED');
    const quotaRes = await reserveOutboundFollowupQuota({
      userId: params.userId,
      deviceId: task.device_id,

    });

    if (!quotaRes.ok) {
      throw new Error(quotaRes.reason || 'QUOTA_EXCEEDED');
    }

    let dispatched = false;
    const effectiveQr = task.custom_qr_data_url || (profile.qr_enabled ? profile.qr_image_data_url : '');
    if (device) {
      const channelLookup = await findChannelWithSecretsBySlug(device.gowa_device_id);
      if (device.channel_type === 'WHATSAPP_GOWA' && GOWA_BASE_URL) {
        try {
          await sendGowaTextMessage(
            getGowaContext(),
            device.gowa_device_id,
            task.customer_contact,
            rendered, params.idempotencyKey
          );
          dispatched = true;
        } catch {
          dispatched = false;
        }
      } else if (
        device.channel_type === 'TELEGRAM' &&
        channelLookup?.secrets.telegram_bot_token?.trim() &&
        /^\d+$/.test(task.customer_contact.trim())
      ) {
        try {
          const tgResp = await fetch(
            `https://api.telegram.org/bot${channelLookup.secrets.telegram_bot_token.trim()}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chat_id: task.customer_contact.trim(), text: rendered }),
              signal: AbortSignal.timeout(8000),
            }
          );
          dispatched = tgResp.ok;
        } catch {
          dispatched = false;
        }
      }
    }

    await recordOutboundFollowupResult({
      userId: params.userId, deviceId: task.device_id, recipientContact: task.customer_contact, sent: dispatched, message:rendered
    });
    const updatedTask = dispatched ? await updateCustomerFollowupStatus(params.userId, task.id, {
      status: 'SENT',
      last_message_sent: rendered,
    }) : task;

    return {
      task: updatedTask,
      rendered_message: rendered,
      dispatched,
      qr_included: Boolean(shouldIncludePayment && effectiveQr),
      remaining_quota: quotaRes.remaining_quota,
    };
  }

export function registerCommerceRoutes(app: express.Express) {
  app.get('/api/payments/profile', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const profile = await getPaymentProfile(req.user!.id);
      return res.json({ profile });
    } catch (err) {
      console.error('Get payment profile error:', err);
      return res.status(500).json({ error: 'Could not load payment modes' });
    }
  });

  app.put('/api/payments/profile', authMiddleware, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.payment_link_enabled && body.payment_link_url && !isSafeHttpUrl(String(body.payment_link_url))) {
      return res.status(400).json({ error: 'Payment link must start with https:// or http://' });
    }
    if (body.qr_enabled && body.qr_image_data_url && !isValidQrImageDataUrl(String(body.qr_image_data_url))) {
      return res.status(400).json({
        error: 'Please upload a valid PNG, JPG, or WebP QR code image (under 300 KB).',
      });
    }
    try {
      const profile = await upsertPaymentProfile(req.user!.id, sanitizePaymentProfile(body));
      return res.json({ profile });
    } catch (err) {
      console.error('Save payment profile error:', err);
      return res.status(500).json({ error: 'Could not save customer payment modes' });
    }
  });

  app.get('/api/followups/rules', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const rules = await listFollowupRules(req.user!.id);
      return res.json({ rules });
    } catch (err) {
      console.error('List followup rules error:', err);
      return res.status(500).json({ error: 'Could not load follow-up rules' });
    }
  });

  app.put('/api/followups/rules/:triggerType', authMiddleware, async (req: AuthedRequest, res) => {
    const triggerType = String(req.params.triggerType || '').toUpperCase();
    if (!isValidFollowupTrigger(triggerType)) {
      return res.status(400).json({ error: 'Unknown follow-up type' });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const deviceId = String(body.device_id || '').trim();
    if (deviceId) {
      if (!isValidUuid(deviceId)) {
        return res.status(400).json({ error: 'Invalid messaging channel selected' });
      }
      const dev = await findUserDevice(deviceId, req.user!.id);
      if (!dev) {
        return res.status(404).json({ error: 'Selected channel was not found' });
      }
    }

    try {
      const rule = await upsertFollowupRule(req.user!.id, triggerType, {
        enabled: Boolean(body.enabled),
        device_id: deviceId,
        delay_hours: Number(body.delay_hours) || 0,
        message_template: String(body.message_template || ''),
        include_payment_modes: Boolean(body.include_payment_modes),
      });
      return res.json({ rule });
    } catch (err) {
      console.error('Update followup rule error:', err);
      return res.status(500).json({ error: 'Could not save follow-up rule' });
    }
  });

  app.get('/api/followups/tasks', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const tasks = await listCustomerFollowups(req.user!.id, 80);
      return res.json({ tasks });
    } catch (err) {
      console.error('List followup tasks error:', err);
      return res.status(500).json({ error: 'Could not load order follow-up requests' });
    }
  });

  app.post('/api/followups/tasks', authMiddleware, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const deviceId = String(body.device_id || '').trim();
    const triggerType = String(body.trigger_type || 'ORDER_DELIVERED').toUpperCase();
    const customerContact = String(body.customer_contact || '').trim();
    const customLink = String(body.custom_payment_link || '').trim();
    const customQr = String(body.custom_qr_data_url || '').trim();

    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Please select a messaging channel to assign this to.' });
    }
    if (!isValidFollowupTrigger(triggerType)) {
      return res.status(400).json({ error: 'Please select a valid follow-up scenario.' });
    }
    if (!customerContact) {
      return res.status(400).json({ error: 'Customer phone number or chat handle is required.' });
    }
    if (customLink && !isSafeHttpUrl(customLink)) {
      return res.status(400).json({ error: 'Custom payment link must start with https:// or http://' });
    }
    if (customQr && !isValidQrImageDataUrl(customQr)) {
      return res.status(400).json({ error: 'Custom QR must be a PNG, JPG, or WebP image (under 300 KB).' });
    }

    const validModes: PaymentModeKey[] = Array.isArray(body.selected_payment_modes)
      ? body.selected_payment_modes.filter((m): m is PaymentModeKey =>
          ['payment_link', 'upi', 'qr_code', 'bank_transfer', 'cod'].includes(String(m))
        )
      : [];

    try {
      const dev = await findUserDevice(deviceId, req.user!.id);
      if (!dev) {
        return res.status(404).json({ error: 'Messaging channel not found' });
      }

      const task = await createCustomerFollowup(req.user!.id, {
        device_id: deviceId,
        trigger_type: triggerType,
        customer_name: String(body.customer_name || 'Customer'),
        customer_contact: customerContact,
        order_id: String(body.order_id || 'ORD-NEW'),
        product_name: String(body.product_name || 'Order Item'),
        amount_display: String(body.amount_display || ''),
        custom_payment_note: String(body.custom_payment_note || ''),
        custom_payment_link: customLink,
        custom_qr_data_url: customQr,
        selected_payment_modes: validModes,
        status: 'SCHEDULED',
      });

      if (body.send_now) {
        const sentRes = await dispatchFollowupTaskMessage({
          userId: req.user!.id,
          taskId: task.id,
        });
        return res.status(201).json(sentRes);
      }

      return res.status(201).json({ task });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'QUOTA_EXCEEDED') {
        return res.status(429).json({ error: 'Monthly reply limit reached. Upgrade or ask Admin for more replies.' });
      }
      console.error('Create followup task error:', err);
      return res.status(500).json({ error: 'Could not create order follow-up task' });
    }
  });

  app.post('/api/followups/tasks/:taskId/send', authMiddleware, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '');
    if (!isValidUuid(taskId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    try {
      const sentRes = await dispatchFollowupTaskMessage({
        userId: req.user!.id,
        taskId,
      });
      return res.json(sentRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'TASK_NOT_FOUND') {
        return res.status(404).json({ error: 'Follow-up request not found' });
      }
      if (msg === 'QUOTA_EXCEEDED') {
        return res.status(429).json({ error: 'Monthly reply limit reached. Upgrade your plan to send more follow-ups.' });
      }
      console.error('Send followup task error:', err);
      return res.status(500).json({ error: 'Could not send customer follow-up' });
    }
  });

  app.patch('/api/followups/tasks/:taskId/status', authMiddleware, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '');
    const status = String(req.body?.status || '').toUpperCase();
    if (!isValidUuid(taskId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    if (!isValidFollowupStatus(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    try {
      const updated = await updateCustomerFollowupStatus(req.user!.id, taskId, {
        status,
        customer_feedback:
          typeof req.body?.customer_feedback === 'string' ? req.body.customer_feedback : undefined,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Follow-up request not found' });
      }
      return res.json({ task: updated });
    } catch (err) {
      console.error('Update followup status error:', err);
      return res.status(500).json({ error: 'Could not update status' });
    }
  });

  app.delete('/api/followups/tasks/:taskId', authMiddleware, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '');
    if (!isValidUuid(taskId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    try {
      const deleted = await deleteCustomerFollowup(req.user!.id, taskId);
      if (!deleted) {
        return res.status(404).json({ error: 'Follow-up request not found' });
      }
      return res.json({ deleted: true });
    } catch (err) {
      console.error('Delete followup task error:', err);
      return res.status(500).json({ error: 'Could not remove follow-up request' });
    }
  });

  // Public Store Order Event Receiver (Shopify / WooCommerce / Custom Checkout)
  app.post('/api/webhooks/orders/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found) {
        return res.status(404).json({ error: 'Channel not found' });
      }

      const expectedSecret =
        found.secrets.telegram_webhook_secret?.trim() || found.secrets.instagram_app_secret?.trim() || '';
      if (expectedSecret) {
        const providedSecret = String(req.headers['x-store-secret'] || '');
        if (!constantTimeEqualStrings(expectedSecret, providedSecret)) {
          return res.status(401).json({ error: 'Invalid store secret header' });
        }
      }

      const headerTopic = String(req.headers['x-shopify-topic'] || req.headers['x-wc-webhook-topic'] || '');
      const normalized = normalizeEcommerceWebhookPayload((req.body || {}) as Record<string, unknown>, headerTopic);
      if (!normalized) {
        return res.status(400).json({ error: 'Customer contact phone or handle is required in order event.' });
      }

      const rules = await listFollowupRules(found.device.user_id);
      const matchingRule = rules.find((r) => r.trigger_type === normalized.trigger_type);
      const targetDeviceId = matchingRule?.device_id || found.device.id;

      const task = await createCustomerFollowup(found.device.user_id, {
        device_id: targetDeviceId,
        trigger_type: normalized.trigger_type,
        customer_name: normalized.customer_name,
        customer_contact: normalized.customer_contact,
        order_id: normalized.order_id,
        product_name: normalized.product_name,
        amount_display: normalized.amount_display,
        custom_payment_link: normalized.custom_payment_link,
        status: 'SCHEDULED',
      });

      if (matchingRule?.enabled && matchingRule.delay_hours === 0) {
        const dispatchedRes = await dispatchFollowupTaskMessage({
          userId: found.device.user_id,
          taskId: task.id,
        });
        return res.status(201).json({ ok: true, auto_sent: dispatchedRes.dispatched, ...dispatchedRes });
      }

      return res.status(201).json({ ok: true, auto_sent: false, task });
    } catch (err) {
      console.error('Order webhook error:', err);
      return res.status(500).json({ error: 'Could not process store order event' });
    }
  });


}
