import 'dotenv/config';
import express from 'express';
import {
  cancelPendingOwnerConfirmations,
  createCustomerFollowup,
  deleteCustomerFollowup,
  findChannelWithSecretsBySlug,
  findCustomerFollowupById,
  findUserDevice,
  getPaymentProfile,
  listCustomerFollowups,
  listFollowupRules,
  listPendingOwnerConfirmations,
  recordOutboundFollowupResult,
  reserveOutboundFollowupQuota,
  updateCustomerFollowupStatus,
  updateDeviceConnection,
  updatePendingOwnerConfirmationAmount,
  upsertFollowupRule,
  upsertPaymentProfile,
} from '../db';
import { constantTimeEqualStrings } from '../crypto';
import { checkGowaDeviceStatus, sendGowaPresentedReply } from '../gowaClient';
import { syncSingleDeviceWithGowa } from '../services/gowaStatusSync';
import { isValidUuid } from '../../src/lib/securityRules';
import {
  formatPaymentInstructionsText,
  formatShortTaskRef,
  getEnabledPaymentModes,
  isSafeHttpUrl,
  isValidFollowupStatus,
  isValidFollowupTrigger,
  isValidQrImageDataUrl,
  normalizeEcommerceWebhookPayload,
  renderFollowupTemplate,
  sanitizePaymentProfile,
  type CustomerFollowupTask,
  type PaymentModeKey,
} from '../../src/lib/commerceFollowup';
import { resolvePaymentQrImageDataUrl } from '../services/paymentQr';
import { deliveryKey, gowaSendMessageId } from '../gowaWebhook.mjs';
import { resolveLocalCurrencyCode } from '../../src/lib/geoCurrency';
import {
  buildOwnerBatchConfirmationPrompt,
  formatAmountWithCurrency,
  parseOwnerCommandChain,
  shouldConfirmOwnerCommandBatch,
} from '../../src/lib/ownerCommands';
import {
  operationSelectionId,
  stripLinksFromMessageText,
  type ButtonOperationKind,
  type QuickReplyButton,
} from '../services/replyPresentation';
import { GOWA_BASE_URL, INTERNAL_N8N_SECRET, type AuthedRequest, getGowaContext, authMiddleware, resolveRequestCurrency } from '../runtime';

export function formatGowaPhoneTarget(contact: string): string {
  const trimmed = String(contact || '').trim();
  if (/@(?:lid|s\.whatsapp\.net|g\.us)$/i.test(trimmed)) {
    return trimmed.replace(/:\d+(?=@s\.whatsapp\.net$)/i, '');
  }
  const digits = trimmed.replace(/\D/g, '');
  return digits || trimmed;
}

export function renderFollowupCustomerBody(params: {
  profile: Awaited<ReturnType<typeof getPaymentProfile>>;
  rules: Awaited<ReturnType<typeof listFollowupRules>>;
  trigger_type: CustomerFollowupTask['trigger_type'];
  customer_name: string;
  order_id: string;
  product_name: string;
  amount_display: string;
  currency_code?: string;
  task_id?: string;
  selected_payment_modes?: PaymentModeKey[];
  custom_payment_link?: string;
  custom_qr_data_url?: string;
  custom_payment_note?: string;
}): {
  rendered: string;
  shouldIncludePayment: boolean;
  effectiveQr: string;
} {
  const matchingRule = params.rules.find((r) => r.trigger_type === params.trigger_type);
  const selectedModes = params.selected_payment_modes || [];
  const shouldIncludePayment =
    params.trigger_type === 'PAYMENT_REQUEST' ||
    Boolean(matchingRule?.include_payment_modes) ||
    selectedModes.length > 0 ||
    Boolean(params.custom_payment_link) ||
    Boolean(params.custom_qr_data_url);

  const paymentInstructions = shouldIncludePayment
    ? formatPaymentInstructionsText(params.profile, {
        custom_payment_link: params.custom_payment_link || undefined,
        custom_qr_data_url: params.custom_qr_data_url || undefined,
        custom_payment_note: params.custom_payment_note || undefined,
        selected_payment_modes: selectedModes.length > 0 ? selectedModes : undefined,
        orderId: params.order_id || undefined,
        amountDisplay: params.amount_display || undefined,
        currencyCode: params.currency_code || undefined,
        taskId: params.task_id || undefined,
        omitLinksInText: true,
      })
    : '';

  const renderedRaw = renderFollowupTemplate({
    template: matchingRule?.message_template || 'Hi {customer}, update for order #{order_id} ({product}).',
    customerName: params.customer_name,
    orderId: params.order_id,
    productName: params.product_name,
    amountDisplay: params.amount_display,
    paymentInstructions,
  });

  const effectiveQr =
    params.custom_qr_data_url || (params.profile.qr_enabled ? params.profile.qr_image_data_url : '');

  return {
    rendered: stripLinksFromMessageText(renderedRaw),
    shouldIncludePayment,
    effectiveQr,
  };
}

export async function notifyOwnerSelfCustomerPaid(params: {
  userId: string;
  device: NonNullable<Awaited<ReturnType<typeof findUserDevice>>>;
  task: CustomerFollowupTask | null;
  customerContact: string;
  customerReply: string;
  inboundMessageId: string;
  quotedMessageId?: string;
  currencyCode?: string;
  amountDisplay?: string;
}): Promise<{ sent: boolean; message: string }> {
  const ownerPhone = params.device.phone_number?.replace(/\D/g, '') || '';
  const profile = await getPaymentProfile(params.userId).catch(() => null);
  if (profile?.owner_send_self_receipt === false) {
    return { sent: false, message: '' };
  }

  const localCurrency = resolveLocalCurrencyCode({
    explicitCurrency: params.currencyCode || params.task?.currency_code,
    profileCurrency: profile?.default_currency,
    phoneDigits: params.task?.customer_contact || params.customerContact || ownerPhone,
  });
  const rawAmount = params.amountDisplay || params.task?.amount_display || '';
  const amountFormatted = rawAmount ? formatAmountWithCurrency(rawAmount, localCurrency) : '';
  const customerLabel = params.task?.customer_name?.trim()
    ? `${params.task.customer_name.trim()} (${params.customerContact})`
    : params.customerContact;

  const shortRef = formatShortTaskRef(params.task?.id);
  const idLines = [
    shortRef ? `• Ref: ${shortRef}` : '',
    params.task?.id ? `• Request UUID: ${params.task.id}` : '',
    params.task?.order_id ? `• Order ID: #${params.task.order_id.replace(/^#/, '')}` : '',
    params.inboundMessageId ? `• Customer Msg ID: ${params.inboundMessageId}` : '',
    params.task?.outbound_message_id
      ? `• Payment Request Msg ID: ${params.task.outbound_message_id}`
      : '',
    params.quotedMessageId ? `• Replied To Msg ID: ${params.quotedMessageId}` : '',
    `• Ledger Key: ${deliveryKey(params.device.gowa_device_id, params.inboundMessageId)}`,
  ].filter(Boolean);

  const lines = [
    '✅ Customer Paid!',
    `Customer: ${customerLabel}`,
    amountFormatted ? `Amount: ${amountFormatted} (${localCurrency})` : `Currency: ${localCurrency}`,
    params.task?.product_name ? `Item: ${params.task.product_name}` : '',
    params.customerReply.trim() ? `Customer Reply: "${params.customerReply.trim().slice(0, 220)}"` : '',
    '',
    'Message Identifiers:',
    ...idLines,
  ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

  const syncedDevice =
    params.device.channel_type === 'WHATSAPP_GOWA' &&
    GOWA_BASE_URL &&
    (params.device.connection_status !== 'CONNECTED' || !ownerPhone)
      ? await syncSingleDeviceWithGowa(params.device, {
          gowaEnabled: Boolean(GOWA_BASE_URL),
          checkStatus: (gowaDeviceId, currentPhone) =>
            checkGowaDeviceStatus(getGowaContext(), gowaDeviceId, currentPhone),
          updateConnection: updateDeviceConnection,
        })
      : params.device;
  const effectiveOwnerPhone = syncedDevice.phone_number?.replace(/\D/g, '') || ownerPhone;

  const receiptBody = stripLinksFromMessageText(lines.join('\n'));
  if (
    syncedDevice.channel_type !== 'WHATSAPP_GOWA' ||
    syncedDevice.connection_status !== 'CONNECTED' ||
    !effectiveOwnerPhone ||
    !GOWA_BASE_URL
  ) {
    return { sent: false, message: receiptBody };
  }

  let sent = false;
  try {
    await reserveOutboundFollowupQuota({
      userId: params.userId,
      deviceId: params.device.id,
    }).catch(() => ({ ok: false, remaining_quota: 0 }));
    await sendGowaPresentedReply(
      getGowaContext(),
      params.device.gowa_device_id,
      effectiveOwnerPhone,
      { body: receiptBody, buttons: [] },
      deliveryKey(params.device.gowa_device_id, `customer-paid:${params.inboundMessageId}`)
    );
    sent = true;
  } catch {
    sent = false;
  } finally {
    await recordOutboundFollowupResult({
      userId: params.userId,
      deviceId: params.device.id,
      recipientContact: effectiveOwnerPhone,
      sent,
      message: receiptBody,
    }).catch(() => {});
  }

  return { sent, message: receiptBody };
}

export async function sendOwnerSelfConfirmationPrompt(params: {
  device: NonNullable<Awaited<ReturnType<typeof findUserDevice>>>;
  interactiveButtonsEnabled?: boolean;
  promptText: string;
  idempotencyKey: string;
}): Promise<boolean> {
  const syncedDevice =
    params.device.channel_type === 'WHATSAPP_GOWA' &&
    GOWA_BASE_URL &&
    (params.device.connection_status !== 'CONNECTED' || !params.device.phone_number)
      ? await syncSingleDeviceWithGowa(params.device, {
          gowaEnabled: Boolean(GOWA_BASE_URL),
          checkStatus: (gowaDeviceId, currentPhone) =>
            checkGowaDeviceStatus(getGowaContext(), gowaDeviceId, currentPhone),
          updateConnection: updateDeviceConnection,
        })
      : params.device;
  const ownerPhone = syncedDevice.phone_number?.replace(/\D/g, '') || '';
  if (
    syncedDevice.channel_type !== 'WHATSAPP_GOWA' ||
    syncedDevice.connection_status !== 'CONNECTED' ||
    !ownerPhone ||
    !GOWA_BASE_URL
  ) {
    return false;
  }

  const scope = {
    device: params.device.gowa_device_id,
    sender: ownerPhone,
    key: INTERNAL_N8N_SECRET,
  };
  const interactive = params.interactiveButtonsEnabled !== false;
  const buttons: QuickReplyButton[] = interactive
    ? [
        {
          name: 'quick_reply',
          params: {
            display_text: 'Confirm / Send',
            id: operationSelectionId(scope, { kind: 'owner_confirm' }),
          },
        },
        {
          name: 'quick_reply',
          params: {
            display_text: 'Reject',
            id: operationSelectionId(scope, { kind: 'owner_cancel' }),
          },
        },
      ]
    : [];

  try {
    await sendGowaPresentedReply(
      getGowaContext(),
      params.device.gowa_device_id,
      ownerPhone,
      { body: stripLinksFromMessageText(params.promptText), buttons },
      params.idempotencyKey
    );
    return true;
  } catch {
    return false;
  }
}

export async function dispatchFollowupTaskMessage(params: {
    userId: string;
    taskId: string;
    idempotencyKey?: string;
    allowOfflinePreview?: boolean;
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

    const localCurrency = resolveLocalCurrencyCode({
      explicitCurrency: task.currency_code,
      profileCurrency: profile.default_currency,
      phoneDigits: task.customer_contact || device?.phone_number,
    });
    const displayAmount = task.amount_display
      ? formatAmountWithCurrency(task.amount_display, localCurrency)
      : '';

    const shortRef = formatShortTaskRef(task.id);
    const wantsQrMode =
      task.selected_payment_modes.length === 0 ||
      task.selected_payment_modes.includes('qr_code') ||
      task.selected_payment_modes.includes('upi') ||
      task.selected_payment_modes.includes('payment_link');
    const resolvedQr = wantsQrMode
      ? await resolvePaymentQrImageDataUrl({
          profile,
          task,
          amountDisplay: displayAmount,
          currencyCode: localCurrency,
          orderId: task.order_id,
          shortRef,
          forceGenerate: task.selected_payment_modes.includes('qr_code'),
        })
      : { qrDataUrl: '', source: 'none' as const };
    const effectiveQrForTask = resolvedQr.qrDataUrl || task.custom_qr_data_url || '';

    const { rendered, shouldIncludePayment } = renderFollowupCustomerBody({
      profile,
      rules,
      trigger_type: task.trigger_type,
      customer_name: task.customer_name,
      order_id: task.order_id,
      product_name: task.product_name,
      amount_display: displayAmount,
      currency_code: localCurrency,
      task_id: task.id,
      selected_payment_modes: task.selected_payment_modes,
      custom_payment_link: task.custom_payment_link,
      custom_qr_data_url: effectiveQrForTask || undefined,
      custom_payment_note: task.custom_payment_note,
    });

    const buildFollowupButtons = (
      gowaDeviceId: string,
      recipientPhone: string
    ): QuickReplyButton[] => {
      const scope = {
        device: gowaDeviceId,
        sender: formatGowaPhoneTarget(recipientPhone),
        key: INTERNAL_N8N_SECRET,
      };
      const out: QuickReplyButton[] = [];
      if (shouldIncludePayment) {
        const enabledModes = getEnabledPaymentModes(profile, {
          custom_qr_data_url: effectiveQrForTask || undefined,
          selected_payment_modes:
            task.selected_payment_modes.length > 0 ? task.selected_payment_modes : undefined,
        }).filter((m) => m !== 'payment_link');

        for (const mode of enabledModes.slice(0, 2)) {
          const mapping: Record<
            Exclude<PaymentModeKey, 'payment_link'>,
            { kind: ButtonOperationKind; label: string }
          > = {
            upi: { kind: 'pay_upi', label: 'Pay with UPI' },
            qr_code: { kind: 'pay_qr', label: 'Get QR Code' },
            bank_transfer: { kind: 'pay_bank', label: 'Bank Details' },
            cod: { kind: 'pay_cod', label: 'Pay on Delivery' },
          };
          const info = mapping[mode];
          out.push({
            name: 'quick_reply',
            params: {
              display_text: info.label,
              id: operationSelectionId(scope, { kind: info.kind, taskId: task.id }),
            },
          });
        }
        out.push({
          name: 'quick_reply',
          params: {
            display_text: 'Payment Done',
            id: operationSelectionId(scope, { kind: 'followup_paid', taskId: task.id }),
          },
        });
      } else {
        out.push(
          {
            name: 'quick_reply',
            params: {
              display_text: 'All Good',
              id: operationSelectionId(scope, { kind: 'followup_confirm_ok', taskId: task.id }),
            },
          },
          {
            name: 'quick_reply',
            params: {
              display_text: 'Need Help',
              id: operationSelectionId(scope, { kind: 'followup_need_help', taskId: task.id }),
            },
          }
        );
      }
      return out.slice(0, 3);
    };

    const syncedDevice =
      device &&
      device.channel_type === 'WHATSAPP_GOWA' &&
      device.connection_status !== 'CONNECTED' &&
      GOWA_BASE_URL
        ? await syncSingleDeviceWithGowa(device, {
            gowaEnabled: Boolean(GOWA_BASE_URL),
            checkStatus: (gowaDeviceId, currentPhone) =>
              checkGowaDeviceStatus(getGowaContext(), gowaDeviceId, currentPhone),
            updateConnection: updateDeviceConnection,
          })
        : device;

    const isConnected = Boolean(syncedDevice && syncedDevice.connection_status === 'CONNECTED');
    if (!isConnected && !params.allowOfflinePreview) {
      throw new Error('DEVICE_NOT_CONNECTED');
    }

    if (!isConnected && params.allowOfflinePreview) {
      const updatedTask = await updateCustomerFollowupStatus(params.userId, task.id, {
        status: 'SENT',
        last_message_sent: rendered,
      });
      return {
        task: updatedTask,
        rendered_message: rendered,
        dispatched: false,
        qr_included: Boolean(shouldIncludePayment && effectiveQrForTask),
        remaining_quota: 0,
      };
    }

    const quotaRes = await reserveOutboundFollowupQuota({
      userId: params.userId,
      deviceId: task.device_id,
    });

    if (!quotaRes.ok) {
      throw new Error(quotaRes.reason || 'QUOTA_EXCEEDED');
    }

    let dispatched = false;
    let outboundMsgId = '';
    const attachQrOnDispatch = Boolean(shouldIncludePayment && effectiveQrForTask) && wantsQrMode;

    if (device) {
      const channelLookup = await findChannelWithSecretsBySlug(device.gowa_device_id);
      if (device.channel_type === 'WHATSAPP_GOWA' && GOWA_BASE_URL) {
        try {
          const interactiveEnabled = channelLookup?.secrets.interactive_buttons !== false;
          const gowaTarget = formatGowaPhoneTarget(task.customer_contact);
          const buttons = interactiveEnabled
            ? buildFollowupButtons(device.gowa_device_id, gowaTarget)
            : [];
          const qrCaption = attachQrOnDispatch
            ? [
                task.order_id ? `Order #${task.order_id}` : 'Payment QR Code',
                displayAmount ? `Amount: ${displayAmount} (${localCurrency})` : `Currency: ${localCurrency}`,
                profile.qr_caption || 'Scan QR code with your payment app.',
                shortRef ? `Ref: ${shortRef}` : '',
              ]
                .filter(Boolean)
                .join('\n')
                .slice(0, 1024)
            : undefined;
          const sendRes = await sendGowaPresentedReply(
            getGowaContext(),
            device.gowa_device_id,
            gowaTarget,
            {
              body: rendered,
              buttons,
              ...(attachQrOnDispatch
                ? { image_data_url: effectiveQrForTask, image_caption: qrCaption }
                : {}),
            },
            params.idempotencyKey || `followup:${task.id}`
          );
          outboundMsgId = gowaSendMessageId(sendRes) || '';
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
          const buttons = buildFollowupButtons(device.gowa_device_id, task.customer_contact);
          const replyMarkup =
            buttons.length > 0
              ? {
                  reply_markup: {
                    inline_keyboard: [
                      buttons.map((b) => ({
                        text: b.params.display_text,
                        callback_data: b.params.display_text,
                      })),
                    ],
                  },
                }
              : {};
          const tgResp = await fetch(
            `https://api.telegram.org/bot${channelLookup.secrets.telegram_bot_token.trim()}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chat_id: task.customer_contact.trim(), text: rendered, ...replyMarkup }),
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
      userId: params.userId,
      deviceId: task.device_id,
      recipientContact: task.customer_contact,
      sent: dispatched,
      message: rendered,
    });
    const updatedTask = dispatched
      ? await updateCustomerFollowupStatus(params.userId, task.id, {
          status: 'SENT',
          last_message_sent: rendered,
          ...(outboundMsgId ? { outbound_message_id: outboundMsgId } : {}),
        })
      : params.allowOfflinePreview && task.status === 'PENDING_CONFIRMATION'
        ? await updateCustomerFollowupStatus(params.userId, task.id, {
            status: 'SCHEDULED',
            last_message_sent: rendered,
          })
        : task;

    return {
      task: updatedTask,
      rendered_message: rendered,
      dispatched,
      qr_included: Boolean(shouldIncludePayment && effectiveQrForTask),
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

      const [profile, rules, channelLookup] = await Promise.all([
        getPaymentProfile(req.user!.id),
        listFollowupRules(req.user!.id),
        findChannelWithSecretsBySlug(dev.gowa_device_id),
      ]);

      const shouldAskSelfConfirm =
        Boolean(body.confirm_in_self_chat) ||
        (Boolean(body.send_now) &&
          profile.owner_confirm_mode === 'always' &&
          !body.skip_self_confirm);

      const localCurrency = resolveLocalCurrencyCode({
        explicitCurrency: typeof body.currency_code === 'string' ? body.currency_code : undefined,
        requestCurrency: resolveRequestCurrency(req),
        profileCurrency: profile.default_currency,
        phoneDigits: customerContact || dev.phone_number,
      });
      const rawAmount = String(body.amount_display || '').trim();
      const formattedAmount = rawAmount ? formatAmountWithCurrency(rawAmount, localCurrency) : '';

      const task = await createCustomerFollowup(req.user!.id, {
        device_id: deviceId,
        trigger_type: triggerType,
        customer_name: String(body.customer_name || 'Customer'),
        customer_contact: customerContact,
        order_id: String(body.order_id || 'ORD-NEW'),
        product_name: String(body.product_name || 'Order Item'),
        amount_display: formattedAmount,
        currency_code: localCurrency,
        custom_payment_note: String(body.custom_payment_note || ''),
        custom_payment_link: customLink,
        custom_qr_data_url: customQr,
        selected_payment_modes: validModes,
        status: shouldAskSelfConfirm ? 'PENDING_CONFIRMATION' : 'SCHEDULED',
      });

      if (shouldAskSelfConfirm) {
        const previewQr = await resolvePaymentQrImageDataUrl({
          profile,
          task,
          amountDisplay: task.amount_display,
          currencyCode: localCurrency,
          orderId: task.order_id,
          shortRef: formatShortTaskRef(task.id),
          forceGenerate: task.selected_payment_modes.includes('qr_code'),
        });
        const { rendered } = renderFollowupCustomerBody({
          profile,
          rules,
          trigger_type: task.trigger_type,
          customer_name: task.customer_name,
          order_id: task.order_id,
          product_name: task.product_name,
          amount_display: task.amount_display,
          currency_code: localCurrency,
          task_id: task.id,
          selected_payment_modes: task.selected_payment_modes,
          custom_payment_link: task.custom_payment_link,
          custom_qr_data_url: previewQr.qrDataUrl || task.custom_qr_data_url || undefined,
          custom_payment_note: task.custom_payment_note,
        });
        const confirmCmd = {
          action: task.trigger_type,
          keyword: 'confirm',
          explicit_keyword: true,
          inferred_action: false,
          target_phone: formatGowaPhoneTarget(task.customer_contact),
          amount_display: task.amount_display,
          order_id: task.order_id,
          note: task.product_name,
        };
        const confirmationPrompt = buildOwnerBatchConfirmationPrompt(
          [confirmCmd],
          localCurrency,
          { previewBodies: [rendered], orderIds: [task.order_id] }
        );
        const selfPromptDispatched = await sendOwnerSelfConfirmationPrompt({
          device: dev,
          interactiveButtonsEnabled: channelLookup?.secrets.interactive_buttons !== false,
          promptText: confirmationPrompt,
          idempotencyKey: `owner-self-task:${task.id}:${Date.now()}`,
        });
        return res.status(201).json({
          task,
          rendered_message: rendered,
          dispatched: false,
          confirmation_required: true,
          self_prompt_dispatched: selfPromptDispatched,
          confirmation_prompt: confirmationPrompt,
        });
      }

      if (body.send_now) {
        const sentRes = await dispatchFollowupTaskMessage({
          userId: req.user!.id,
          taskId: task.id,
          allowOfflinePreview: true,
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
        allowOfflinePreview: true,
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

  // Self-Message / Chained Batch Command Runner (supports single or multi-line extraction + confirmation queue)
  app.post('/api/followups/self-command', authMiddleware, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const deviceId = String(body.device_id || '').trim();
    const rawMessage = String(body.raw_message || '').trim();
    const defaultDialDigits = String(body.default_dial_digits || '').replace(/\D/g, '').slice(0, 4);
    const confirmOverrideReq =
      body.confirm_mode_override === 'always' ||
      body.confirm_mode_override === 'smart' ||
      body.confirm_mode_override === 'never'
        ? body.confirm_mode_override
        : undefined;

    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Please select a messaging channel first.' });
    }
    if (!rawMessage || rawMessage.length > 2000) {
      return res.status(400).json({ error: 'Enter a message between 1 and 2000 characters.' });
    }

    try {
      const dev = await findUserDevice(deviceId, req.user!.id);
      if (!dev) {
        return res.status(404).json({ error: 'Selected channel was not found.' });
      }

      const connectedOwnerDigits = dev.phone_number?.replace(/\D/g, '') || '';
      const ownerDigits =
        (!body.prefer_dial_digits && connectedOwnerDigits) ||
        (defaultDialDigits ? `${defaultDialDigits}0000000000` : '') ||
        connectedOwnerDigits;
      const chain = parseOwnerCommandChain(rawMessage, {
        chat: 'self',
        ownerDigits,
      });

      if (chain.kind === 'not_command') {
        return res.json({
          kind: 'not_command',
          error: 'No valid customer mobile number was found. Include a 10-digit number or +country code.',
        });
      }
      if (chain.kind === 'error') {
        return res.json({
          kind: 'error',
          error: chain.help_prompt,
        });
      }
      if (chain.kind === 'help') {
        return res.json({ kind: 'help' });
      }

      const [profile, rules, channelLookup] = await Promise.all([
        getPaymentProfile(req.user!.id),
        listFollowupRules(req.user!.id),
        findChannelWithSecretsBySlug(dev.gowa_device_id),
      ]);
      const effectiveMode =
        chain.confirm_override || confirmOverrideReq || profile.owner_confirm_mode || 'smart';
      const needsConfirmation = shouldConfirmOwnerCommandBatch(chain.commands, effectiveMode);

      const batchCurrency = resolveLocalCurrencyCode({
        explicitCurrency: typeof body.currency_code === 'string' ? body.currency_code : undefined,
        requestCurrency: resolveRequestCurrency(req),
        profileCurrency: profile.default_currency,
        phoneDigits: chain.commands[0]?.target_phone || connectedOwnerDigits,
      });

      if (needsConfirmation) {
        const queuedTasks: CustomerFollowupTask[] = [];
        const previewBodies: string[] = [];
        const orderIds: string[] = [];
        for (const cmd of chain.commands) {
          const orderId = cmd.order_id || `ORD-${Math.floor(1000 + Math.random() * 9000)}`;
          const triggerType: CustomerFollowupTask['trigger_type'] =
            cmd.action === 'HELP' ? 'PAYMENT_REQUEST' : cmd.action;
          const productName = cmd.note || 'Payment Reminder';
          const cmdCurrency = resolveLocalCurrencyCode({
            explicitCurrency: typeof body.currency_code === 'string' ? body.currency_code : undefined,
            requestCurrency: resolveRequestCurrency(req),
            profileCurrency: profile.default_currency,
            phoneDigits: cmd.target_phone || connectedOwnerDigits,
          });
          const amountDisplay = formatAmountWithCurrency(cmd.amount_display, cmdCurrency);
          const created = await createCustomerFollowup(req.user!.id, {
            device_id: dev.id,
            trigger_type: triggerType,
            customer_name: 'Customer',
            customer_contact: cmd.target_phone.startsWith('+')
              ? cmd.target_phone
              : `+${cmd.target_phone}`,
            order_id: orderId,
            product_name: productName,
            amount_display: amountDisplay,
            currency_code: cmdCurrency,
            status: 'PENDING_CONFIRMATION',
          });
          const previewQr = await resolvePaymentQrImageDataUrl({
            profile,
            task: created,
            amountDisplay: created.amount_display,
            currencyCode: cmdCurrency,
            orderId: created.order_id,
            shortRef: formatShortTaskRef(created.id),
          });
          const { rendered } = renderFollowupCustomerBody({
            profile,
            rules,
            trigger_type: created.trigger_type,
            customer_name: created.customer_name,
            order_id: created.order_id,
            product_name: created.product_name,
            amount_display: created.amount_display,
            currency_code: cmdCurrency,
            task_id: created.id,
            custom_qr_data_url: previewQr.qrDataUrl || undefined,
          });
          previewBodies.push(rendered);
          orderIds.push(created.order_id);
          queuedTasks.push(created);
        }

        const confirmationPrompt = buildOwnerBatchConfirmationPrompt(
          chain.commands,
          batchCurrency,
          { previewBodies, orderIds }
        );

        const selfPromptDispatched = await sendOwnerSelfConfirmationPrompt({
          device: dev,
          interactiveButtonsEnabled: channelLookup?.secrets.interactive_buttons !== false,
          promptText: confirmationPrompt,
          idempotencyKey: `owner-self-cmd:${Date.now()}`,
        });

        return res.status(201).json({
          kind: 'confirmation_required',
          tasks: queuedTasks,
          confirmation_prompt: confirmationPrompt,
          self_prompt_dispatched: selfPromptDispatched,
        });
      }

      const sentTasks: CustomerFollowupTask[] = [];
      const sentBodies: string[] = [];
      const sentOrderIds: string[] = [];
      let dispatchedCount = 0;
      for (const cmd of chain.commands) {
        const orderId = cmd.order_id || `ORD-${Math.floor(1000 + Math.random() * 9000)}`;
        const triggerType: CustomerFollowupTask['trigger_type'] =
          cmd.action === 'HELP' ? 'PAYMENT_REQUEST' : cmd.action;
        const productName = cmd.note || 'Payment Reminder';
        const cmdCurrency = resolveLocalCurrencyCode({
          explicitCurrency: typeof body.currency_code === 'string' ? body.currency_code : undefined,
          requestCurrency: resolveRequestCurrency(req),
          profileCurrency: profile.default_currency,
          phoneDigits: cmd.target_phone || connectedOwnerDigits,
        });
        const amountDisplay = formatAmountWithCurrency(cmd.amount_display, cmdCurrency);
        const created = await createCustomerFollowup(req.user!.id, {
          device_id: dev.id,
          trigger_type: triggerType,
          customer_name: 'Customer',
          customer_contact: cmd.target_phone.startsWith('+')
            ? cmd.target_phone
            : `+${cmd.target_phone}`,
          order_id: orderId,
          product_name: productName,
          amount_display: amountDisplay,
          currency_code: cmdCurrency,
          status: 'SCHEDULED',
        });
        const sentRes = await dispatchFollowupTaskMessage({
          userId: req.user!.id,
          taskId: created.id,
          allowOfflinePreview: true,
        });
        if (sentRes.dispatched) dispatchedCount += 1;
        if (sentRes.task) sentTasks.push(sentRes.task);
        sentBodies.push(sentRes.rendered_message);
        sentOrderIds.push(orderId);
      }

      const confirmationPrompt = buildOwnerBatchConfirmationPrompt(
        chain.commands,
        batchCurrency,
        { previewBodies: sentBodies, orderIds: sentOrderIds }
      );

      return res.status(201).json({
        kind: 'sent',
        tasks: sentTasks,
        sent_count: sentTasks.length,
        dispatched_count: dispatchedCount,
        confirmation_prompt: confirmationPrompt,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'QUOTA_EXCEEDED') {
        return res.status(429).json({ error: 'Monthly reply limit reached. Upgrade to send more.' });
      }
      console.error('Self-command execution error:', err);
      return res.status(500).json({ error: 'Could not process chained command.' });
    }
  });

  app.post('/api/followups/confirm-pending', authMiddleware, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const action = String(body.action || '').toUpperCase();
    const deviceId = typeof body.device_id === 'string' && body.device_id.trim() ? body.device_id.trim() : undefined;
    const amountOverride = typeof body.amount_override === 'string' ? body.amount_override.trim() : '';

    if (action !== 'CONFIRM' && action !== 'CANCEL') {
      return res.status(400).json({ error: 'Action must be CONFIRM or CANCEL.' });
    }
    if (deviceId && !isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid channel identifier.' });
    }

    try {
      const pending = await listPendingOwnerConfirmations(req.user!.id, deviceId);
      if (action === 'CANCEL') {
        const cancelledCount = await cancelPendingOwnerConfirmations(req.user!.id, deviceId);
        return res.json({ action: 'CANCEL', cancelled_count: cancelledCount, tasks: [] });
      }

      const profile = await getPaymentProfile(req.user!.id);
      const updatedTasks: CustomerFollowupTask[] = [];
      let dispatchedCount = 0;
      for (const t of pending) {
        if (amountOverride && !t.amount_display) {
          const tCurrency = resolveLocalCurrencyCode({
            explicitCurrency: t.currency_code,
            requestCurrency: resolveRequestCurrency(req),
            profileCurrency: profile.default_currency,
            phoneDigits: t.customer_contact,
          });
          await updatePendingOwnerConfirmationAmount(
            req.user!.id,
            t.id,
            formatAmountWithCurrency(amountOverride, tCurrency)
          );
        }
        const sentRes = await dispatchFollowupTaskMessage({
          userId: req.user!.id,
          taskId: t.id,
          allowOfflinePreview: true,
        });
        if (sentRes.dispatched) dispatchedCount += 1;
        if (sentRes.task) updatedTasks.push(sentRes.task);
      }

      return res.json({
        action: 'CONFIRM',
        sent_count: updatedTasks.length,
        dispatched_count: dispatchedCount,
        tasks: updatedTasks,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'QUOTA_EXCEEDED') {
        return res.status(429).json({ error: 'Monthly reply limit reached.' });
      }
      console.error('Confirm pending followups error:', err);
      return res.status(500).json({ error: 'Could not process pending confirmations.' });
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

      const [rules, profile] = await Promise.all([
        listFollowupRules(found.device.user_id),
        getPaymentProfile(found.device.user_id),
      ]);
      const matchingRule = rules.find((r) => r.trigger_type === normalized.trigger_type);
      const targetDeviceId = matchingRule?.device_id || found.device.id;
      const webhookCurrency = resolveLocalCurrencyCode({
        explicitCurrency: typeof req.body?.currency === 'string' ? String(req.body.currency) : undefined,
        requestCurrency: resolveRequestCurrency(req),
        profileCurrency: profile.default_currency,
        phoneDigits: normalized.customer_contact || found.device.phone_number,
      });
      const formattedWebhookAmount = normalized.amount_display
        ? formatAmountWithCurrency(normalized.amount_display, webhookCurrency)
        : '';

      const task = await createCustomerFollowup(found.device.user_id, {
        device_id: targetDeviceId,
        trigger_type: normalized.trigger_type,
        customer_name: normalized.customer_name,
        customer_contact: normalized.customer_contact,
        order_id: normalized.order_id,
        product_name: normalized.product_name,
        amount_display: formattedWebhookAmount,
        currency_code: webhookCurrency,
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
