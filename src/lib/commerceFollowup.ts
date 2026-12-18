import type { InteractiveReplyOption } from './affectiveEngine';

export type FollowupTriggerType =
  | 'ORDER_DELIVERED'
  | 'REVIEW_REQUEST'
  | 'PRODUCT_FOLLOWUP'
  | 'REORDER_REMINDER'
  | 'PAYMENT_REQUEST';

export type FollowupStatus =
  | 'SCHEDULED'
  | 'PENDING_CONFIRMATION'
  | 'SENT'
  | 'REPLIED'
  | 'PAID'
  | 'COMPLETED'
  | 'CANCELLED';

export type OwnerConfirmMode = 'always' | 'smart' | 'never';

export type PaymentModeKey = 'payment_link' | 'upi' | 'qr_code' | 'bank_transfer' | 'cod';

export interface CustomerPaymentProfile {
  business_display_name: string;
  allow_customer_choice: boolean;
  default_currency: string;
  owner_confirm_mode: OwnerConfirmMode;
  owner_send_self_receipt: boolean;
  payment_link_enabled: boolean;
  payment_link_url: string;
  payment_link_label: string;
  upi_enabled: boolean;
  upi_id: string;
  upi_payee_name: string;
  qr_enabled: boolean;
  qr_image_data_url: string;
  qr_caption: string;
  bank_enabled: boolean;
  bank_name: string;
  bank_account_holder: string;
  bank_account_number: string;
  bank_routing_code: string;
  cod_enabled: boolean;
  cod_note: string;
  updated_at?: string;
}

export interface FollowupRuleConfig {
  id?: string;
  trigger_type: FollowupTriggerType;
  enabled: boolean;
  device_id: string;
  delay_hours: number;
  message_template: string;
  include_payment_modes: boolean;
  updated_at?: string;
}

export interface CustomerFollowupTask {
  id: string;
  user_id?: string;
  device_id: string;
  channel_label?: string;
  trigger_type: FollowupTriggerType;
  customer_name: string;
  customer_contact: string;
  order_id: string;
  product_name: string;
  amount_display: string;
  currency_code?: string;
  outbound_message_id?: string;
  status: FollowupStatus;
  custom_payment_note: string;
  custom_qr_data_url: string;
  custom_payment_link: string;
  selected_payment_modes: PaymentModeKey[];
  customer_feedback: string;
  last_message_sent: string;
  created_at: string;
  sent_at: string | null;
  completed_at: string | null;
}

export const FOLLOWUP_TRIGGER_ORDER: FollowupTriggerType[] = [
  'ORDER_DELIVERED',
  'REVIEW_REQUEST',
  'PRODUCT_FOLLOWUP',
  'REORDER_REMINDER',
  'PAYMENT_REQUEST',
];

export const FOLLOWUP_TRIGGER_META: Record<
  FollowupTriggerType,
  {
    title: string;
    subtitle: string;
    defaultDelayHours: number;
    defaultIncludePayment: boolean;
    defaultTemplate: string;
    eventAlias: string;
  }
> = {
  ORDER_DELIVERED: {
    title: 'Order Delivered Check-In',
    subtitle: 'Greet the shopper once their package arrives and confirm everything looks great.',
    defaultDelayHours: 1,
    defaultIncludePayment: false,
    eventAlias: 'order_delivered',
    defaultTemplate:
      'Hi {customer}! Your order #{order_id} ({product}) has been delivered. Did everything arrive safely? Reply anytime if you need help!',
  },
  REVIEW_REQUEST: {
    title: 'Review & Feedback Request',
    subtitle: 'Invite happy buyers to share a quick rating or review right in chat.',
    defaultDelayHours: 48,
    defaultIncludePayment: false,
    eventAlias: 'review_request',
    defaultTemplate:
      'Hi {customer}, how are you enjoying your {product} from order #{order_id}? Reply with 1 to 5 stars or share a quick note — we read every review!',
  },
  PRODUCT_FOLLOWUP: {
    title: 'Product Care & Usage Follow-Up',
    subtitle: 'Send helpful setup tips, care advice, or warranty details for their item.',
    defaultDelayHours: 72,
    defaultIncludePayment: false,
    eventAlias: 'product_followup',
    defaultTemplate:
      'Quick check-in from our team, {customer}! Here is a helpful tip for getting the best out of your {product} (Order #{order_id}). Need setup help? Just reply here.',
  },
  REORDER_REMINDER: {
    title: 'Reorder & Restock Reminder',
    subtitle: 'Remind repeat buyers when it is time to refill or reorder their favorite item.',
    defaultDelayHours: 720,
    defaultIncludePayment: true,
    eventAlias: 'reorder_reminder',
    defaultTemplate:
      'Hi {customer}! Running low on {product}? Reply REORDER for #{order_id} and we will send your fresh order & quick payment options right away.',
  },
  PAYMENT_REQUEST: {
    title: 'Payment Reminder & Collection',
    subtitle: 'Share your enabled payment link, UPI ID, QR code, or bank details to collect payment.',
    defaultDelayHours: 0,
    defaultIncludePayment: true,
    eventAlias: 'payment_request',
    defaultTemplate:
      'Hi {customer}, here are the payment options for your order #{order_id} ({product}) — Total: {amount}. Choose the payment option that works best for you below:',
  },
};

export const PAYMENT_MODE_LABELS: Record<PaymentModeKey, string> = {
  payment_link: 'Online Payment Link',
  upi: 'UPI ID',
  qr_code: 'Payment QR (Pay by Scan)',
  bank_transfer: 'Bank Transfer',
  cod: 'Pay on Delivery',
};

export function createDefaultPaymentProfile(): CustomerPaymentProfile {
  return {
    business_display_name: 'Our Store',
    allow_customer_choice: true,
    default_currency: 'USD',
    owner_confirm_mode: 'smart',
    owner_send_self_receipt: true,
    payment_link_enabled: false,
    payment_link_url: '',
    payment_link_label: 'Pay Securely Online',
    upi_enabled: false,
    upi_id: '',
    upi_payee_name: '',
    qr_enabled: false,
    qr_image_data_url: '',
    qr_caption: 'Scan this QR code with any payment app and reply with a screenshot.',
    bank_enabled: false,
    bank_name: '',
    bank_account_holder: '',
    bank_account_number: '',
    bank_routing_code: '',
    cod_enabled: false,
    cod_note: 'Cash or card on delivery is available at your doorstep.',
  };
}

export function createDefaultFollowupRules(defaultDeviceId = ''): FollowupRuleConfig[] {
  return FOLLOWUP_TRIGGER_ORDER.map((triggerType) => {
    const meta = FOLLOWUP_TRIGGER_META[triggerType];
    return {
      trigger_type: triggerType,
      enabled: triggerType === 'ORDER_DELIVERED' || triggerType === 'PAYMENT_REQUEST',
      device_id: defaultDeviceId,
      delay_hours: meta.defaultDelayHours,
      message_template: meta.defaultTemplate,
      include_payment_modes: meta.defaultIncludePayment,
    };
  });
}

export function isValidFollowupTrigger(value: unknown): value is FollowupTriggerType {
  return typeof value === 'string' && FOLLOWUP_TRIGGER_ORDER.includes(value as FollowupTriggerType);
}

export function isValidFollowupStatus(value: unknown): value is FollowupStatus {
  return (
    value === 'SCHEDULED' ||
    value === 'PENDING_CONFIRMATION' ||
    value === 'SENT' ||
    value === 'REPLIED' ||
    value === 'PAID' ||
    value === 'COMPLETED' ||
    value === 'CANCELLED'
  );
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// Strict validation: accepts only safe PNG/JPEG/WebP base64 images (blocks SVG/HTML scripts) or https:// URLs
export function isValidQrImageDataUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.length > 420_000) return false;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizePaymentProfile(raw: Partial<CustomerPaymentProfile>): CustomerPaymentProfile {
  const base = createDefaultPaymentProfile();
  const cleanStr = (val: unknown, max = 200) => (typeof val === 'string' ? val.trim().slice(0, max) : '');

  const paymentLinkUrl = cleanStr(raw.payment_link_url, 500);
  const qrImage = typeof raw.qr_image_data_url === 'string' ? raw.qr_image_data_url.trim() : '';

  const confirmMode: OwnerConfirmMode =
    raw.owner_confirm_mode === 'always' ||
    raw.owner_confirm_mode === 'smart' ||
    raw.owner_confirm_mode === 'never'
      ? raw.owner_confirm_mode
      : base.owner_confirm_mode;

  return {
    business_display_name: cleanStr(raw.business_display_name, 100) || base.business_display_name,
    allow_customer_choice:
      typeof raw.allow_customer_choice === 'boolean' ? raw.allow_customer_choice : base.allow_customer_choice,
    default_currency: cleanStr(raw.default_currency, 8).toUpperCase() || base.default_currency,
    owner_confirm_mode: confirmMode,
    owner_send_self_receipt:
      typeof raw.owner_send_self_receipt === 'boolean'
        ? raw.owner_send_self_receipt
        : base.owner_send_self_receipt,
    payment_link_enabled: Boolean(raw.payment_link_enabled) && isSafeHttpUrl(paymentLinkUrl),
    payment_link_url: isSafeHttpUrl(paymentLinkUrl) ? paymentLinkUrl : '',
    payment_link_label: cleanStr(raw.payment_link_label, 60) || base.payment_link_label,
    upi_enabled: Boolean(raw.upi_enabled) && cleanStr(raw.upi_id, 120).length > 0,
    upi_id: cleanStr(raw.upi_id, 120),
    upi_payee_name: cleanStr(raw.upi_payee_name, 100),
    qr_enabled: Boolean(raw.qr_enabled) && isValidQrImageDataUrl(qrImage),
    qr_image_data_url: isValidQrImageDataUrl(qrImage) ? qrImage : '',
    qr_caption: cleanStr(raw.qr_caption, 240) || base.qr_caption,
    bank_enabled:
      Boolean(raw.bank_enabled) &&
      (cleanStr(raw.bank_account_number, 64).length > 0 || cleanStr(raw.bank_name, 100).length > 0),
    bank_name: cleanStr(raw.bank_name, 100),
    bank_account_holder: cleanStr(raw.bank_account_holder, 100),
    bank_account_number: cleanStr(raw.bank_account_number, 64),
    bank_routing_code: cleanStr(raw.bank_routing_code, 48),
    cod_enabled: Boolean(raw.cod_enabled),
    cod_note: cleanStr(raw.cod_note, 240) || base.cod_note,
    updated_at: raw.updated_at,
  };
}

export function getEnabledPaymentModes(
  profile: CustomerPaymentProfile,
  override?: {
    custom_qr_data_url?: string;
    custom_payment_link?: string;
    selected_payment_modes?: PaymentModeKey[];
  }
): PaymentModeKey[] {
  const filterSet =
    override?.selected_payment_modes && override.selected_payment_modes.length > 0
      ? new Set(override.selected_payment_modes)
      : null;

  const modes: PaymentModeKey[] = [];
  const hasLink =
    (override?.custom_payment_link && isSafeHttpUrl(override.custom_payment_link)) ||
    (profile.payment_link_enabled && isSafeHttpUrl(profile.payment_link_url));
  const hasQr =
    (override?.custom_qr_data_url && isValidQrImageDataUrl(override.custom_qr_data_url)) ||
    (profile.qr_enabled && isValidQrImageDataUrl(profile.qr_image_data_url));

  if (hasLink && (!filterSet || filterSet.has('payment_link'))) modes.push('payment_link');
  if (profile.upi_enabled && profile.upi_id && (!filterSet || filterSet.has('upi'))) modes.push('upi');
  if (hasQr && (!filterSet || filterSet.has('qr_code'))) modes.push('qr_code');
  if (profile.bank_enabled && profile.bank_account_number && (!filterSet || filterSet.has('bank_transfer'))) {
    modes.push('bank_transfer');
  }
  if (profile.cod_enabled && (!filterSet || filterSet.has('cod'))) modes.push('cod');

  return modes;
}

/**
 * Returns a compact 6-char alphanumeric reference (4-9 chars) for customer messages.
 * Full UUIDs remain internal (database, signed button payloads, and owner receipts).
 */
export function formatShortTaskRef(taskId?: string | null): string {
  const clean = String(taskId || '')
    .trim()
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase();
  if (clean.length < 4) return clean;
  if (clean.length <= 9) return clean;
  return clean.slice(0, 6);
}

export function formatPaymentInstructionsText(
  profile: CustomerPaymentProfile,
  override?: {
    custom_qr_data_url?: string;
    custom_payment_link?: string;
    custom_payment_note?: string;
    selected_payment_modes?: PaymentModeKey[];
    focusMode?: PaymentModeKey | null;
    orderId?: string;
    amountDisplay?: string;
    currencyCode?: string;
    taskId?: string;
    omitLinksInText?: boolean;
  }
): string {
  const enabled = getEnabledPaymentModes(profile, override);
  const targetModes =
    override?.focusMode && enabled.includes(override.focusMode) ? [override.focusMode] : enabled;
  const shortRef = formatShortTaskRef(override?.taskId);

  const lines: string[] = [];
  const headerParts: string[] = [];
  if (override?.orderId?.trim()) {
    headerParts.push(`Order #${override.orderId.trim().replace(/^#/, '')}`);
  }
  if (override?.amountDisplay?.trim()) {
    headerParts.push(`Amount Due: ${override.amountDisplay.trim()}`);
  } else if (override?.currencyCode?.trim()) {
    headerParts.push(`Currency: ${override.currencyCode.trim().toUpperCase()}`);
  }
  if (headerParts.length > 0) {
    lines.push(headerParts.join(' · '));
  }

  if (targetModes.length === 0) {
    if (lines.length === 0) {
      return 'Tap a button below or reply here and our team will assist with your payment right away.';
    }
    lines.push('Tap a button below or reply here and our team will assist with your payment right away.');
    if (shortRef) {
      lines.push(`Ref: ${shortRef}`);
    }
    return lines.join('\n');
  }

  const effectiveLink =
    override?.custom_payment_link && isSafeHttpUrl(override.custom_payment_link)
      ? override.custom_payment_link
      : profile.payment_link_url;
  const effectiveQr =
    override?.custom_qr_data_url && isValidQrImageDataUrl(override.custom_qr_data_url)
      ? override.custom_qr_data_url
      : profile.qr_image_data_url;

  for (const mode of targetModes) {
    if (mode === 'payment_link' && effectiveLink) {
      if (override?.omitLinksInText) {
        lines.push(`• ${profile.payment_link_label || 'Online Payment'}: Tap a payment button below to continue.`);
      } else {
        lines.push(`• ${profile.payment_link_label || 'Online Payment Link'}: ${effectiveLink}`);
      }
    } else if (mode === 'upi' && profile.upi_id) {
      const payeePart = profile.upi_payee_name ? ` (${profile.upi_payee_name})` : '';
      lines.push(`• UPI ID: ${profile.upi_id}${payeePart}`);
    } else if (mode === 'qr_code' && effectiveQr) {
      lines.push(`• Payment QR Code attached — ${profile.qr_caption || 'Scan with your payment app to pay.'}`);
    } else if (mode === 'bank_transfer' && profile.bank_account_number) {
      const parts = [
        profile.bank_name ? `Bank: ${profile.bank_name}` : '',
        profile.bank_account_holder ? `Name: ${profile.bank_account_holder}` : '',
        `A/C: ${profile.bank_account_number}`,
        profile.bank_routing_code ? `IFSC/Routing: ${profile.bank_routing_code}` : '',
      ].filter(Boolean);
      lines.push(`• Bank Transfer: ${parts.join(' · ')}`);
    } else if (mode === 'cod') {
      lines.push(`• Pay on Delivery: ${profile.cod_note}`);
    }
  }

  if (override?.custom_payment_note?.trim()) {
    lines.push(`Note: ${override.custom_payment_note.trim()}`);
  }
  if (shortRef) {
    lines.push(`Ref: ${shortRef}`);
  }

  return lines.join('\n');
}

export function buildInteractivePaymentOptions(
  profile: CustomerPaymentProfile,
  override?: {
    custom_qr_data_url?: string;
    custom_payment_link?: string;
    selected_payment_modes?: PaymentModeKey[];
  }
): InteractiveReplyOption[] {
  const modes = getEnabledPaymentModes(profile, override).filter((m) => m !== 'payment_link');
  return modes.slice(0, 3).map((mode) => {
    if (mode === 'upi') {
      return { id: 'pay-upi', label: 'Pay with UPI', payload: 'send upi id' };
    }
    if (mode === 'qr_code') {
      return { id: 'pay-qr', label: 'Get QR Code', payload: 'send qr code' };
    }
    if (mode === 'bank_transfer') {
      return { id: 'pay-bank', label: 'Bank Details', payload: 'send bank details' };
    }
    return { id: 'pay-cod', label: 'Pay on Delivery', payload: 'cash on delivery' };
  });
}

export function detectFocusedPaymentMode(messageText: string): PaymentModeKey | null {
  const lower = messageText.toLowerCase();
  const hits: PaymentModeKey[] = [];
  if (/\b(qr|qrcode|scanner|scan)\b/.test(lower)) hits.push('qr_code');
  if (/\b(upi|gpay|phonepe|paytm|bhim)\b/.test(lower)) hits.push('upi');
  if (/\b(bank|account|ifsc|iban|swift|neft|imps|rtgs|transfer)\b/.test(lower)) hits.push('bank_transfer');
  if (/\b(link|card|checkout|online|stripe|razorpay|paypal)\b/.test(lower)) hits.push('payment_link');
  if (/\b(cod|cash on delivery|doorstep)\b/.test(lower)) hits.push('cod');
  return hits.length === 1 ? hits[0] : null;
}

export function detectGetQrMessage(messageText: string): boolean {
  const clean = String(messageText || '').trim().toLowerCase();
  if (!clean || detectPaymentDoneMessage(clean)) return false;
  return (
    /^(?:get\s*qr(?:\s*code)?|send\s*qr(?:\s*code)?|show\s*qr(?:\s*code)?|qr(?:\s*code)?|pay\s*(?:by|via|with)?\s*qr(?:\s*code)?|scan\s*(?:and\s*pay|qr)|qr\s*bhejo|qr\s*code\s*bhejo)\b/i.test(
      clean
    ) ||
    /\b(?:get|send|share|show|give)\s+(?:me\s+)?(?:the\s+|your\s+|a\s+)?(?:payment\s+|upi\s+)?qr(?:\s*code)?\b/i.test(
      clean
    ) ||
    /\b(?:upi|payment|pay)\s+qr(?:\s*code)?\b/i.test(clean)
  );
}

export function detectPaymentDoneMessage(messageText: string): boolean {
  const clean = String(messageText || '').trim().toLowerCase();
  if (!clean || clean.length > 240) return false;
  if (
    /\b(?:not\s+paid|not\s+done|didn['’]?t\s+pay|did\s+not\s+pay|haven['’]?t\s+paid|have\s+not\s+paid|unpaid|failed|declined|pending|cannot\s+pay|can['’]?t\s+pay|unable\s+to\s+pay|how\s+to\s+pay|nahi\s+(?:kiya|hua|bheja)|mat)\b/i.test(
      clean
    )
  ) {
    return false;
  }
  return (
    /\b(?:payment\s+(?:is\s+)?(?:done|completed?|made|sent|transferred|success(?:ful)?|received)|paid(?:\s+(?:now|already|today|via|by|through|on))?|i\s+(?:have\s+|just\s+)?paid|already\s+paid|just\s+paid|(?:amount|bill|due|invoice)\s+(?:is\s+)?paid|(?:upi|qr|gpay|phonepe|paytm|transfer)\s+(?:is\s+)?(?:done|paid|completed?|sent)|done\s+(?:with\s+)?payment|sent\s+(?:the\s+)?payment|transferred\s+(?:the\s+)?amount|bhugtan\s+(?:ho\s+gaya|kar\s+diya)|payment\s+kar\s+diya|paise?\s+bhej\s+diy[ae])\b/i.test(
      clean
    ) || /^(?:paid|done\s+payment)$/i.test(clean)
  );
}

export function extractMessageIdentifiers(text: string): {
  uuids: string[];
  shortRefs: string[];
  orderIds: string[];
} {
  const src = String(text || '');
  const uuids = Array.from(
    new Set(
      (src.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi) || []).map((u) =>
        u.toLowerCase()
      )
    )
  );
  const shortRefs: string[] = [];
  const explicitRefMatches = src.matchAll(
    /\bref(?:\s*id|\s*no\.?)?\s*[:#-]?\s*([A-Za-z0-9]{4,9})(?![A-Za-z0-9-])\b/gi
  );
  for (const m of explicitRefMatches) {
    if (m[1]) shortRefs.push(m[1].trim().toLowerCase());
  }
  const orderIds: string[] = [];
  const hashOrdMatches = src.matchAll(/(?:#|order\s*(?:id|no\.?|#)?\s*[:#-]?\s*)(ORD-[A-Za-z0-9_-]{2,32}|[A-Za-z]{2,5}-\d{2,10}|[A-Za-z0-9_-]{3,24})/gi);
  for (const m of hashOrdMatches) {
    if (m[1]) orderIds.push(m[1].trim().toUpperCase());
  }
  const bareOrdMatches = src.matchAll(/\b(ORD-[A-Za-z0-9_-]{2,32})\b/gi);
  for (const m of bareOrdMatches) {
    if (m[1]) orderIds.push(m[1].trim().toUpperCase());
  }
  return {
    uuids,
    shortRefs: Array.from(new Set(shortRefs)),
    orderIds: Array.from(new Set(orderIds)),
  };
}

export function renderFollowupTemplate(params: {
  template: string;
  customerName: string;
  orderId: string;
  productName: string;
  amountDisplay: string;
  paymentInstructions?: string;
}): string {
  const safeName = params.customerName.trim() || 'there';
  const safeOrder = params.orderId.trim() || 'your order';
  const safeProduct = params.productName.trim() || 'your item';
  const safeAmount = params.amountDisplay.trim() || 'as shown on your invoice';

  let out = params.template
    .replace(/\{customer\}/gi, safeName)
    .replace(/\{order_id\}/gi, safeOrder)
    .replace(/\{product\}/gi, safeProduct)
    .replace(/\{amount\}/gi, safeAmount);

  if (out.includes('{payment_details}')) {
    out = out.replace(/\{payment_details\}/gi, params.paymentInstructions || '');
  } else if (params.paymentInstructions && params.paymentInstructions.trim()) {
    out = `${out.trim()}\n\n${params.paymentInstructions.trim()}`;
  }

  return out.trim();
}

export interface NormalizedEcommerceEvent {
  trigger_type: FollowupTriggerType;
  customer_name: string;
  customer_contact: string;
  order_id: string;
  product_name: string;
  amount_display: string;
  custom_payment_link: string;
}

// Normalizes Shopify, WooCommerce, or generic ecommerce store payloads into a unified order follow-up
export function normalizeEcommerceWebhookPayload(
  payload: Record<string, unknown>,
  headerTopic = ''
): NormalizedEcommerceEvent | null {
  if (!payload || typeof payload !== 'object') return null;

  const topicLower = `${headerTopic} ${String(payload.event || payload.topic || payload.trigger_type || payload.status || '')}`.toLowerCase();

  let triggerType: FollowupTriggerType = 'ORDER_DELIVERED';
  if (
    topicLower.includes('payment_request') ||
    topicLower.includes('pending') ||
    topicLower.includes('unpaid') ||
    topicLower.includes('cod') ||
    topicLower.includes('invoice')
  ) {
    triggerType = 'PAYMENT_REQUEST';
  } else if (topicLower.includes('review') || topicLower.includes('feedback')) {
    triggerType = 'REVIEW_REQUEST';
  } else if (topicLower.includes('reorder') || topicLower.includes('refill') || topicLower.includes('reminder')) {
    triggerType = 'REORDER_REMINDER';
  } else if (topicLower.includes('product_followup') || topicLower.includes('care') || topicLower.includes('onboarding')) {
    triggerType = 'PRODUCT_FOLLOWUP';
  }

  const shippingAddr =
    payload.shipping_address && typeof payload.shipping_address === 'object'
      ? (payload.shipping_address as Record<string, unknown>)
      : {};
  const billing =
    payload.billing && typeof payload.billing === 'object'
      ? (payload.billing as Record<string, unknown>)
      : {};
  const customerObj =
    payload.customer && typeof payload.customer === 'object'
      ? (payload.customer as Record<string, unknown>)
      : {};

  const customerName = String(
    payload.customer_name ||
      customerObj.first_name ||
      shippingAddr.name ||
      billing.first_name ||
      'Customer'
  )
    .trim()
    .slice(0, 80);

  const customerContact = String(
    payload.customer_phone ||
      payload.customer_contact ||
      payload.phone ||
      customerObj.phone ||
      shippingAddr.phone ||
      billing.phone ||
      payload.email ||
      ''
  )
    .trim()
    .slice(0, 64);

  if (!customerContact) return null;

  const orderId = String(
    payload.order_id ||
      payload.order_number ||
      payload.name ||
      payload.number ||
      payload.id ||
      'ORD-NEW'
  )
    .replace(/^#/, '')
    .trim()
    .slice(0, 48);

  const lineItems = Array.isArray(payload.line_items) ? payload.line_items : [];
  const firstItem =
    lineItems[0] && typeof lineItems[0] === 'object' ? (lineItems[0] as Record<string, unknown>) : null;

  const productName = String(
    payload.product_name || firstItem?.title || firstItem?.name || 'your order item'
  )
    .trim()
    .slice(0, 120);

  const currency = String(payload.currency || '').trim().toUpperCase();
  const totalRaw = payload.total_price ?? payload.total ?? payload.amount ?? '';
  const amountDisplay =
    typeof payload.amount_display === 'string' && payload.amount_display.trim()
      ? payload.amount_display.trim().slice(0, 40)
      : totalRaw !== ''
        ? `${currency ? `${currency} ` : ''}${String(totalRaw)}`.trim().slice(0, 40)
        : '';

  const paymentUrlCandidate = String(
    payload.payment_url || payload.invoice_url || payload.checkout_url || ''
  ).trim();

  return {
    trigger_type: triggerType,
    customer_name: customerName,
    customer_contact: customerContact,
    order_id: orderId,
    product_name: productName,
    amount_display: amountDisplay,
    custom_payment_link: isSafeHttpUrl(paymentUrlCandidate) ? paymentUrlCandidate : '',
  };
}
