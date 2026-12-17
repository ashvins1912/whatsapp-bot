import type { FollowupTriggerType } from './commerceFollowup';

/**
 * Owner commands: the business owner types a short command on their own linked
 * WhatsApp number and the bot sends the matching follow-up template to a customer.
 *
 *  - In the "Message yourself" chat:   pay 98765 43210 ₹500 #ORD12 shoes
 *                                      (leading "/" optional, phone number required)
 *  - Inside a customer's chat:         /pay 500 #ORD12
 *                                      (leading "/" required, target = that chat)
 */

export type OwnerChatKind = 'self' | 'customer';

export type OwnerCommandAction = FollowupTriggerType | 'HELP';

export interface ParsedOwnerCommand {
  action: OwnerCommandAction;
  keyword: string;
  target_phone: string; // digits only, '' when none was typed
  amount_display: string;
  order_id: string;
  note: string;
}

export type OwnerCommandParseResult =
  | { kind: 'not_command' }
  | { kind: 'error'; keyword: string; error: 'MISSING_PHONE' | 'INVALID_PHONE' }
  | { kind: 'command'; command: ParsedOwnerCommand };

// Longest phrases first so "ask to pay" wins over "pay", "follow up" over "follow".
const KEYWORDS: Array<{ phrase: string; action: OwnerCommandAction }> = [
  { phrase: 'ask to pay', action: 'PAYMENT_REQUEST' },
  { phrase: 'payment request', action: 'PAYMENT_REQUEST' },
  { phrase: 'payment', action: 'PAYMENT_REQUEST' },
  { phrase: 'collect', action: 'PAYMENT_REQUEST' },
  { phrase: 'invoice', action: 'PAYMENT_REQUEST' },
  { phrase: 'pay', action: 'PAYMENT_REQUEST' },
  { phrase: 'reminder', action: 'REORDER_REMINDER' },
  { phrase: 'remind', action: 'REORDER_REMINDER' },
  { phrase: 'reorder', action: 'REORDER_REMINDER' },
  { phrase: 'follow up', action: 'PRODUCT_FOLLOWUP' },
  { phrase: 'follow-up', action: 'PRODUCT_FOLLOWUP' },
  { phrase: 'followup', action: 'PRODUCT_FOLLOWUP' },
  { phrase: 'review', action: 'REVIEW_REQUEST' },
  { phrase: 'feedback', action: 'REVIEW_REQUEST' },
  { phrase: 'delivered', action: 'ORDER_DELIVERED' },
  { phrase: 'help', action: 'HELP' },
  { phrase: 'commands', action: 'HELP' },
];

export const OWNER_COMMAND_LABELS: Record<FollowupTriggerType, string> = {
  PAYMENT_REQUEST: 'Payment request',
  REORDER_REMINDER: 'Reminder',
  PRODUCT_FOLLOWUP: 'Follow-up',
  REVIEW_REQUEST: 'Review request',
  ORDER_DELIVERED: 'Delivery check-in',
};

export function jidToDigits(raw: string): string {
  // GOWA may send "91987...@s.whatsapp.net", "91987...:12@s.whatsapp.net" (device suffix)
  // or "a@s.whatsapp.net in b@s.whatsapp.net"; take the first JID's user part.
  const first = String(raw || '').trim().split(/\s+in\s+/i)[0] || '';
  const user = first.split('@')[0].split(':')[0];
  return user.replace(/\D/g, '');
}

export function isGroupJid(raw: string): boolean {
  return /@g\.us\b/i.test(String(raw || ''));
}

/**
 * Normalize a typed phone number to international digits. A local 10-digit number
 * (optionally with a leading 0) borrows the owner's country code.
 */
export function normalizeTargetPhone(typed: string, ownerDigits: string): string {
  const hasPlus = typed.trim().startsWith('+');
  let digits = typed.replace(/\D/g, '');
  if (!digits) return '';
  if (hasPlus || digits.startsWith('00')) {
    digits = digits.replace(/^00/, '');
  } else {
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length === 10 && ownerDigits.length > 10) {
      digits = ownerDigits.slice(0, ownerDigits.length - 10) + digits;
    }
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

/**
 * Find a phone number typed as one or more space-separated digit groups
 * ("+91 98765 43210", "9876543210"), without swallowing an amount typed next to it.
 */
export function findPhoneSpan(text: string): { start: number; end: number; raw: string } | null {
  const tokens: Array<{ value: string; start: number; end: number }> = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) tokens.push({ value: m[0], start: m.index, end: m.index + m[0].length });
  const phoneLike = (t: string) => /^\+?[\d()-]*\d[\d()-]*[,;]?$/.test(t);

  for (let i = 0; i < tokens.length; i++) {
    if (!phoneLike(tokens[i].value)) continue;
    const plus = tokens[i].value.startsWith('+');
    const max = plus ? 15 : 13;
    let digits = 0;
    for (let j = i; j < tokens.length && phoneLike(tokens[j].value); j++) {
      digits += tokens[j].value.replace(/\D/g, '').length;
      if (digits > max) break;
      if (digits >= 10) {
        const raw = text.slice(tokens[i].start, tokens[j].end).replace(/[,;]$/, '');
        return { start: tokens[i].start, end: tokens[i].start + raw.length, raw };
      }
    }
  }
  return null;
}

const ORDER_RE = /(?:^|\s)(?:#([A-Za-z0-9][\w-]{0,40})|(?:order|ord)\s*(?:no\.?|id)?\s*[:#-]?\s*([A-Za-z0-9][\w-]{0,40}))(?=\s|$|[,;])/i;
const AMOUNT_RE = /(?:^|\s)((?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s*(?:₹|rs\.?|inr|\/-|usd|eur|gbp)?)(?=\s|$|[,;])/i;

export function parseOwnerCommand(
  rawText: string,
  opts: { chat: OwnerChatKind; ownerDigits?: string; chatDigits?: string }
): OwnerCommandParseResult {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 500) return { kind: 'not_command' };

  const slashed = text.startsWith('/');
  // In a customer's chat only an explicit "/command" counts, so normal chatting never triggers it.
  if (opts.chat === 'customer' && !slashed) return { kind: 'not_command' };

  const body = slashed ? text.slice(1).trimStart() : text;
  const lower = body.toLowerCase();
  const hit = KEYWORDS.find(
    (k) => lower === k.phrase || lower.startsWith(`${k.phrase} `) || lower.startsWith(`${k.phrase}:`)
  );
  if (!hit) return { kind: 'not_command' };

  let rest = body.slice(hit.phrase.length).replace(/^[:\s]+/, ' ');
  const keyword = hit.phrase;

  if (hit.action === 'HELP') {
    return {
      kind: 'command',
      command: { action: 'HELP', keyword, target_phone: '', amount_display: '', order_id: '', note: '' },
    };
  }

  const ownerDigits = (opts.ownerDigits || '').replace(/\D/g, '');
  let targetPhone = '';
  const phoneSpan = findPhoneSpan(rest);
  if (phoneSpan) {
    targetPhone = normalizeTargetPhone(phoneSpan.raw, ownerDigits);
    if (opts.chat === 'self' && !targetPhone) return { kind: 'error', keyword, error: 'INVALID_PHONE' };
    rest = `${rest.slice(0, phoneSpan.start)} ${rest.slice(phoneSpan.end)}`;
  }

  if (opts.chat === 'customer') {
    // A number typed inside a customer's chat is ignored as a target; the chat itself is the target.
    targetPhone = (opts.chatDigits || '').replace(/\D/g, '');
    if (!targetPhone) return { kind: 'error', keyword, error: 'MISSING_PHONE' };
  } else if (!targetPhone) {
    return { kind: 'error', keyword, error: 'MISSING_PHONE' };
  }

  let orderId = '';
  const orderMatch = rest.match(ORDER_RE);
  if (orderMatch) {
    orderId = (orderMatch[1] || orderMatch[2] || '').trim();
    rest = rest.replace(orderMatch[0], ' ');
  }

  let amountDisplay = '';
  const amountMatch = rest.match(AMOUNT_RE);
  if (amountMatch) {
    amountDisplay = formatAmount(amountMatch[1]);
    rest = rest.replace(amountMatch[1], ' ');
  }

  const note = rest.replace(/\s+/g, ' ').replace(/^[\s,;:-]+|[\s,;:-]+$/g, '').slice(0, 140);

  return {
    kind: 'command',
    command: {
      action: hit.action,
      keyword,
      target_phone: targetPhone,
      amount_display: amountDisplay,
      order_id: orderId,
      note,
    },
  };
}

function formatAmount(raw: string): string {
  const s = raw.trim();
  const num = (s.match(/\d[\d,]*(?:\.\d{1,2})?/) || [''])[0];
  const lower = s.toLowerCase();
  if (/₹|rs|inr/.test(lower)) return `₹${num}`;
  if (/\$|usd/.test(lower)) return `$${num}`;
  if (/€|eur/.test(lower)) return `€${num}`;
  if (/£|gbp/.test(lower)) return `£${num}`;
  return num; // bare number: caller adds the business's default currency
}

export function formatAmountWithCurrency(amount: string, currencyCode: string): string {
  if (!amount || !/^\d/.test(amount)) return amount;
  const symbols: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };
  const code = (currencyCode || '').toUpperCase();
  return symbols[code] ? `${symbols[code]}${amount}` : code ? `${code} ${amount}` : amount;
}

export function ownerCommandHelpText(): string {
  return [
    '🤖 Owner commands',
    '',
    'In this "Message yourself" chat (type the customer number):',
    '• pay 98765 43210 ₹500 #ORD12 – payment request with your payment options',
    '• remind 98765 43210 – reorder reminder',
    '• follow up 98765 43210 shoes – product follow-up',
    '• review 98765 43210 #ORD12 – review request',
    '• delivered 98765 43210 #ORD12 – delivery check-in',
    '',
    'Inside a customer chat, start with "/": /pay 500 #ORD12',
    'Messages use your Follow-up templates from the dashboard.',
  ].join('\n');
}

export function ownerCommandErrorText(keyword: string, error: 'MISSING_PHONE' | 'INVALID_PHONE'): string {
  const why =
    error === 'INVALID_PHONE'
      ? 'That phone number does not look valid.'
      : 'I could not find the customer phone number.';
  return `⚠️ ${why}\nTry: ${keyword} 98765 43210 ₹500 #ORD12\nSend "help" to see all commands.`;
}
