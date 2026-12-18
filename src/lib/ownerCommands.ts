import {
  FOLLOWUP_TRIGGER_META,
  renderFollowupTemplate,
  type FollowupTriggerType,
} from './commerceFollowup';
import { COUNTRY_DIAL_CATALOG, type CountryDialMeta } from './phoneNumber';

/**
 * Owner commands: the business owner writes a quick message on their own linked
 * WhatsApp number ("Message yourself") — or uses /command inside a customer chat —
 * and the engine extracts mobile numbers, payment due amounts, order IDs, and
 * chained multiple destinations with confirmation support.
 *
 * Supported natural formats in self-chat:
 *  - "9674222014 payment due amount of 100"
 *  - "+91 9674222014"
 *  - "+91 96742 22014 ₹500"
 *  - "pay 98765 43210 ₹500 #ORD12 blue shoes"
 *  - Chained multi-line or semicolon-separated messages:
 *    "9674222014 payment due amount of 100\n+91 96742 22014 due 250"
 */

export type OwnerChatKind = 'self' | 'customer';

export type OwnerCommandAction = FollowupTriggerType | 'HELP';

export type OwnerConfirmPreference = 'always' | 'smart' | 'never';

export interface ParsedOwnerCommand {
  action: OwnerCommandAction;
  keyword: string;
  explicit_keyword: boolean;
  inferred_action: boolean;
  target_phone: string; // digits only (E.164 without '+'), '' when none
  amount_display: string;
  order_id: string;
  note: string;
  raw_clause?: string;
}

export type OwnerCommandParseResult =
  | { kind: 'not_command' }
  | { kind: 'error'; keyword: string; error: 'MISSING_PHONE' | 'INVALID_PHONE'; help_prompt?: string }
  | { kind: 'command'; command: ParsedOwnerCommand };

export interface OwnerChainClauseError {
  raw_clause: string;
  keyword: string;
  error: 'MISSING_PHONE' | 'INVALID_PHONE';
}

export type OwnerCommandChainResult =
  | { kind: 'not_command' }
  | { kind: 'help' }
  | {
      kind: 'error';
      keyword: string;
      error: 'MISSING_PHONE' | 'INVALID_PHONE';
      help_prompt: string;
    }
  | {
      kind: 'chain';
      commands: ParsedOwnerCommand[];
      errors: OwnerChainClauseError[];
      confirm_override?: OwnerConfirmPreference;
      self_confirmation_text: string;
    };

export interface ExtractedPhoneSpan {
  start: number;
  end: number;
  raw: string;
  normalized: string; // international digits without '+'
  e164: string; // '+' + digits
  confidence: number;
}

// Longest phrases first so specific multi-word intents beat single-word ones.
const KEYWORDS: Array<{ phrase: string; action: OwnerCommandAction }> = [
  { phrase: 'payment reminder', action: 'PAYMENT_REQUEST' },
  { phrase: 'payment request', action: 'PAYMENT_REQUEST' },
  { phrase: 'pending payment', action: 'PAYMENT_REQUEST' },
  { phrase: 'payment due', action: 'PAYMENT_REQUEST' },
  { phrase: 'amount due', action: 'PAYMENT_REQUEST' },
  { phrase: 'due amount', action: 'PAYMENT_REQUEST' },
  { phrase: 'balance due', action: 'PAYMENT_REQUEST' },
  { phrase: 'ask to pay', action: 'PAYMENT_REQUEST' },
  { phrase: 'payment qr', action: 'PAYMENT_REQUEST' },
  { phrase: 'qr payment', action: 'PAYMENT_REQUEST' },
  { phrase: 'qr code', action: 'PAYMENT_REQUEST' },
  { phrase: 'qrcode', action: 'PAYMENT_REQUEST' },
  { phrase: 'payment', action: 'PAYMENT_REQUEST' },
  { phrase: 'collect', action: 'PAYMENT_REQUEST' },
  { phrase: 'invoice', action: 'PAYMENT_REQUEST' },
  { phrase: 'due', action: 'PAYMENT_REQUEST' },
  { phrase: 'pay', action: 'PAYMENT_REQUEST' },
  { phrase: 'qr', action: 'PAYMENT_REQUEST' },
  { phrase: 'reorder', action: 'REORDER_REMINDER' },
  { phrase: 'reminder', action: 'REORDER_REMINDER' },
  { phrase: 'remind', action: 'REORDER_REMINDER' },
  { phrase: 'follow up', action: 'PRODUCT_FOLLOWUP' },
  { phrase: 'follow-up', action: 'PRODUCT_FOLLOWUP' },
  { phrase: 'followup', action: 'PRODUCT_FOLLOWUP' },
  { phrase: 'feedback', action: 'REVIEW_REQUEST' },
  { phrase: 'review', action: 'REVIEW_REQUEST' },
  { phrase: 'delivered', action: 'ORDER_DELIVERED' },
  { phrase: 'delivery', action: 'ORDER_DELIVERED' },
  { phrase: 'commands', action: 'HELP' },
  { phrase: 'help', action: 'HELP' },
];

export const OWNER_COMMAND_LABELS: Record<FollowupTriggerType, string> = {
  PAYMENT_REQUEST: 'Payment request',
  REORDER_REMINDER: 'Reminder',
  PRODUCT_FOLLOWUP: 'Follow-up',
  REVIEW_REQUEST: 'Review request',
  ORDER_DELIVERED: 'Delivery check-in',
};

// Sort longest dial code first so '971' beats '91' / '1'.
const DIAL_META_BY_LONGEST_CODE: CountryDialMeta[] = Object.values(COUNTRY_DIAL_CATALOG).sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

export function jidToDigits(raw: string): string {
  const first = String(raw || '').trim().split(/\s+in\s+/i)[0] || '';
  const user = first.split('@')[0].split(':')[0];
  return user.replace(/\D/g, '');
}

export function isGroupJid(raw: string): boolean {
  return /@g\.us\b/i.test(String(raw || ''));
}

function isBotEchoMessage(trimmed: string): boolean {
  return /^(?:✅|⚠️|❌|🤖|📋|⏳|⌛|Confirm sending|Ready to send)/i.test(trimmed);
}

/**
 * Normalize a typed phone number to international digits (without leading '+').
 * Local 10-digit numbers (with optional leading '0' trunk prefix) borrow the owner's country code.
 */
export function normalizeTargetPhone(typed: string, ownerDigits: string): string {
  const trimmed = String(typed || '').trim();
  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';

  const ownerClean = String(ownerDigits || '').replace(/\D/g, '');
  const ownerPrefix = ownerClean.length > 10 ? ownerClean.slice(0, ownerClean.length - 10) : '';

  if (hasPlus || digits.startsWith('00')) {
    digits = digits.replace(/^00/, '');
    if (digits.length < 8 || digits.length > 15) return '';
    return digits;
  }

  // Handle "0 9674222014" or "09674222014"
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  if (digits.length === 10 && ownerPrefix) {
    digits = ownerPrefix + digits;
  } else if (digits.length === 10 && !ownerPrefix) {
    // Keep 10-digit local fallback if owner prefix unavailable (caller/GOWA may pass CC)
    return digits;
  }

  // Validate against known dial code min/max bounds when matched with country code
  const knownDial = DIAL_META_BY_LONGEST_CODE.find((m) => digits.startsWith(m.dialCode));
  if (knownDial && digits.length > 10) {
    const natLen = digits.length - knownDial.dialCode.length;
    if (natLen >= knownDial.minNationalDigits && natLen <= knownDial.maxNationalDigits) {
      return digits;
    }
    // Only reject if too short or wildly over known national bounds
    if (natLen < knownDial.minNationalDigits || natLen > knownDial.maxNationalDigits + 1) {
      return digits.length >= 8 && digits.length <= 15 && !ownerPrefix ? digits : '';
    }
  }

  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

function matchCatalogDialMeta(digits: string): CountryDialMeta | null {
  return DIAL_META_BY_LONGEST_CODE.find((m) => digits.startsWith(m.dialCode)) || null;
}

interface PhoneToken {
  value: string;
  digits: string;
  start: number;
  end: number;
  hasPlus: boolean;
  hasZeroPrefix: boolean;
  precededByBreak: boolean;
  terminatedByBreak: boolean;
  nonPhonePrefix: boolean;
}

/**
 * High-accuracy multi-number phone extractor:
 *  - Understands "+91 9674222014", "+91 96742 22014", "+91-96742-22014", "9674222014",
 *    "+1 415 555 0192", "+44 7911 123456", "98765 43210", "09674222014".
 *  - Uses dial-code expected digit lengths so "+91 96742 22014 100" cleanly stops at 12 digits
 *    and leaves "100" as the payment amount.
 *  - Never merges an amount before a mobile number (e.g. "500 9674222014" -> picks "9674222014").
 *  - Ignores order IDs ("#1234567890") and explicit currency amounts ("₹5000000000").
 */
export function extractAllPhoneSpans(text: string, ownerDigits = ''): ExtractedPhoneSpan[] {
  const source = String(text || '');
  if (!source.trim()) return [];

  const cleanTokens: PhoneToken[] = [];
  const tokenRe = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(source))) {
    const rawTok = m[0];
    const start = m.index;
    const prevGap = start > 0 ? source.slice(cleanTokens.at(-1)?.end ?? 0, start) : '';
    const precededByBreak = /[\n\r,;|/]/.test(prevGap);

    const trailingMatch = rawTok.match(/[,;.:!?]+$/);
    const trimmedTok = trailingMatch ? rawTok.slice(0, rawTok.length - trailingMatch[0].length) : rawTok;
    const terminatedByBreak = Boolean(trailingMatch && /[,;|]/.test(trailingMatch[0]));
    const end = start + trimmedTok.length;

    const nonPhonePrefix = /^[#₹$€£]/.test(trimmedTok);
    const isPhoneCharOnly = /^\+?[\d()\-.\s]+$/.test(trimmedTok);
    const digits = trimmedTok.replace(/\D/g, '');

    cleanTokens.push({
      value: trimmedTok,
      digits,
      start,
      end,
      hasPlus: trimmedTok.startsWith('+'),
      hasZeroPrefix: trimmedTok.startsWith('00'),
      precededByBreak,
      terminatedByBreak,
      nonPhonePrefix: nonPhonePrefix || !isPhoneCharOnly || digits.length === 0,
    });
  }

  const results: ExtractedPhoneSpan[] = [];
  let i = 0;

  while (i < cleanTokens.length) {
    const tok = cleanTokens[i];
    if (tok.nonPhonePrefix) {
      i += 1;
      continue;
    }

    // 1. Explicit international prefix (+CC or 00CC)
    if (tok.hasPlus || tok.hasZeroPrefix) {
      let combinedDigits = tok.hasZeroPrefix ? tok.digits.replace(/^00/, '') : tok.digits;
      const meta = matchCatalogDialMeta(combinedDigits);
      const minTotal = meta ? meta.dialCode.length + meta.minNationalDigits : 10;
      const maxTotal = meta ? meta.dialCode.length + meta.maxNationalDigits : 15;

      let endIdx = i;
      if (combinedDigits.length < minTotal && !tok.terminatedByBreak) {
        for (let j = i + 1; j < cleanTokens.length; j += 1) {
          const next = cleanTokens[j];
          if (next.nonPhonePrefix || next.hasPlus || next.hasZeroPrefix || next.precededByBreak) break;
          // Stop before merging a small trailing amount once we already have a complete 10+ digit number
          if (combinedDigits.length >= minTotal) break;
          if (combinedDigits.length + next.digits.length > maxTotal) break;
          combinedDigits += next.digits;
          endIdx = j;
          if (combinedDigits.length >= minTotal || next.terminatedByBreak) break;
        }
      }

      const raw = source.slice(tok.start, cleanTokens[endIdx].end);
      const normalized = normalizeTargetPhone(raw.startsWith('+') ? raw : `+${raw}`, ownerDigits);
      if (normalized && normalized.length >= 8 && normalized.length <= 15) {
        results.push({
          start: tok.start,
          end: cleanTokens[endIdx].end,
          raw,
          normalized,
          e164: `+${normalized}`,
          confidence: meta ? 1.0 : 0.96,
        });
        i = endIdx + 1;
        continue;
      }
      i += 1;
      continue;
    }

    // 2. Single complete token: 10 digits (local mobile), 11 digits starting with 0, or 11-15 with known CC
    if (tok.digits.length >= 10 && tok.digits.length <= 15) {
      const normalized = normalizeTargetPhone(tok.value, ownerDigits);
      if (normalized) {
        results.push({
          start: tok.start,
          end: tok.end,
          raw: tok.value,
          normalized,
          e164: `+${normalized}`,
          confidence: 0.99,
        });
        i += 1;
        continue;
      }
    }

    // 3. Multi-token number WITHOUT '+' (e.g. "96742 22014", "91 96742 22014", "91 9674222014")
    if (!tok.terminatedByBreak && i + 1 < cleanTokens.length) {
      const next = cleanTokens[i + 1];

      // 3a. Known 2-3 digit dial code (like "91", "44", "971") followed by mobile (e.g. "91 9674222014" or "91 96742 22014")
      const maybeDial = tok.digits.length >= 2 && tok.digits.length <= 3 ? matchCatalogDialMeta(tok.digits) : null;
      if (
        maybeDial &&
        tok.digits === maybeDial.dialCode &&
        !next.nonPhonePrefix &&
        !next.hasPlus &&
        !next.precededByBreak
      ) {
        let sum = tok.digits + next.digits;
        let endIdx = i + 1;
        const targetMin = maybeDial.dialCode.length + maybeDial.minNationalDigits;
        const targetMax = maybeDial.dialCode.length + maybeDial.maxNationalDigits;

        while (sum.length < targetMin && endIdx + 1 < cleanTokens.length) {
          const following = cleanTokens[endIdx + 1];
          if (following.nonPhonePrefix || following.hasPlus || following.precededByBreak) break;
          if (sum.length + following.digits.length > targetMax) break;
          sum += following.digits;
          endIdx += 1;
          if (following.terminatedByBreak) break;
        }

        const natLen = sum.length - maybeDial.dialCode.length;
        if (natLen >= maybeDial.minNationalDigits && natLen <= maybeDial.maxNationalDigits) {
          const raw = source.slice(tok.start, cleanTokens[endIdx].end);
          const normalized = normalizeTargetPhone(`+${sum}`, ownerDigits);
          if (normalized) {
            results.push({
              start: tok.start,
              end: cleanTokens[endIdx].end,
              raw,
              normalized,
              e164: `+${normalized}`,
              confidence: 0.97,
            });
            i = endIdx + 1;
            continue;
          }
        }
      }

      // 3b. Split national groups (like "98765 43210" -> 5+5=10, or "415 555 0192" -> 3+3+4=10).
      // CRITICAL INVARIANT: NEVER merge a preceding 1-4 digit amount ("500" or "100") onto a token >= 8 digits!
      if (!next.nonPhonePrefix && !next.hasPlus && !next.hasZeroPrefix && !next.precededByBreak && next.digits.length < 8) {
        let sum = tok.digits;
        let endIdx = i;
        for (let j = i + 1; j < cleanTokens.length; j += 1) {
          const part = cleanTokens[j];
          if (part.nonPhonePrefix || part.hasPlus || part.hasZeroPrefix || part.precededByBreak) break;
          if (part.digits.length >= 8) break; // Next token is its own full number; do not merge amount into it!
          if (sum.length + part.digits.length > 12) break;
          sum += part.digits;
          endIdx = j;
          if (sum.length === 10 || (sum.length === 11 && sum.startsWith('0')) || part.terminatedByBreak) break;
        }

        if (sum.length === 10 || (sum.length === 11 && sum.startsWith('0'))) {
          const raw = source.slice(tok.start, cleanTokens[endIdx].end);
          const normalized = normalizeTargetPhone(raw, ownerDigits);
          if (normalized) {
            results.push({
              start: tok.start,
              end: cleanTokens[endIdx].end,
              raw,
              normalized,
              e164: `+${normalized}`,
              confidence: 0.95,
            });
            i = endIdx + 1;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  return results;
}

export function findPhoneSpan(text: string, ownerDigits = ''): { start: number; end: number; raw: string } | null {
  const spans = extractAllPhoneSpans(text, ownerDigits);
  if (spans.length === 0) return null;
  return { start: spans[0].start, end: spans[0].end, raw: spans[0].raw };
}

const ORDER_RE =
  /(?:^|\s)(?:#([A-Za-z0-9][\w-]{0,40})|(?:order|ord)\s*(?:no\.?|id)?\s*[:#-]?\s*([A-Za-z0-9][\w-]{0,40}))(?=\s|$|[,;])/i;
const CURRENCY_AMOUNT_RE =
  /(?:^|\s)((?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp|¥|jpy|aed|sar|sgd|s\$|cad|c\$|aud|a\$|brl|r\$|mxn|mx\$|idr|rp)\s*\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s*(?:₹|rs\.?|inr|\/-|usd|eur|gbp|jpy|aed|sar|sgd|cad|aud|brl|mxn|idr))(?=\s|$|[,;])/i;
const CONTEXT_AMOUNT_RE =
  /(?:^|\s)(?:amount(?:\s+of)?|amt(?:\s+of)?|payment\s+due(?:\s+(?:amount\s+)?of)?|due(?:\s+amount)?(?:\s+of)?|balance(?:\s+of)?|pending(?:\s+of)?|bill(?:\s+of)?|total(?:\s+of)?)\s*[:=-]?\s*((?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp|¥|jpy|aed|sar|sgd|s\$|cad|c\$|aud|a\$|brl|r\$|mxn|mx\$|idr|rp)?\s*\d[\d,]*(?:\.\d{1,2})?)(?=\s|$|[,;.])/i;
const TRAILING_CONTEXT_AMOUNT_RE =
  /(?:^|\s)(\d[\d,]*(?:\.\d{1,2})?)\s*(?:due|payable|pending|only|rupees|dollars)(?=\s|$|[,;.])/i;
const BARE_NUMBER_RE = /(?:^|\s)(\d[\d,]*(?:\.\d{1,2})?)(?=\s|$|[,;.])/i;

function formatAmount(raw: string): string {
  const s = raw.trim();
  const num = (s.match(/\d[\d,]*(?:\.\d{1,2})?/) || [''])[0];
  if (!num) return '';
  const lower = s.toLowerCase();
  if (/₹|\brs\.?\b|\binr\b/.test(lower)) return `₹${num}`;
  if (/\bs\$|\bsgd\b/.test(lower)) return `S$${num}`;
  if (/\bc\$|\bcad\b/.test(lower)) return `C$${num}`;
  if (/\ba\$|\baud\b/.test(lower)) return `A$${num}`;
  if (/\br\$|\bbrl\b/.test(lower)) return `R$${num}`;
  if (/\bmx\$|\bmxn\b/.test(lower)) return `MX$${num}`;
  if (/\$|\busd\b/.test(lower)) return `$${num}`;
  if (/€|\beur\b/.test(lower)) return `€${num}`;
  if (/£|\bgbp\b/.test(lower)) return `£${num}`;
  if (/¥|\bjpy\b/.test(lower)) return `¥${num}`;
  if (/\baed\b/.test(lower)) return `AED ${num}`;
  if (/\bsar\b/.test(lower)) return `SAR ${num}`;
  if (/\bidr\b|\brp\b/.test(lower)) return `Rp ${num}`;
  return num;
}

export function formatAmountWithCurrency(amount: string, currencyCode: string): string {
  const trimmed = String(amount || '').trim();
  if (!trimmed) return '';
  if (!/^\d/.test(trimmed)) return trimmed;
  const symbols: Record<string, string> = {
    INR: '₹',
    USD: '$',
    EUR: '€',
    GBP: '£',
    SGD: 'S$',
    JPY: '¥',
    BRL: 'R$',
    MXN: 'MX$',
    CAD: 'C$',
    AUD: 'A$',
    AED: 'AED ',
    SAR: 'SAR ',
    IDR: 'Rp ',
  };
  const code = (currencyCode || '').toUpperCase();
  if (code in symbols) return `${symbols[code]}${trimmed}`;
  return code ? `${code} ${trimmed}` : trimmed;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectKeywordAnywhere(text: string): {
  phrase: string;
  action: OwnerCommandAction;
  cleanText: string;
} | null {
  const lower = text.toLowerCase();
  for (const k of KEYWORDS) {
    const pattern = new RegExp(`(^|\\s)${escapeRegExp(k.phrase)}(?=\\s|$|[:,;])`, 'i');
    const match = pattern.exec(lower);
    if (match) {
      const start = match.index + match[1].length;
      const end = start + k.phrase.length;
      const cleanText = `${text.slice(0, start)} ${text.slice(end)}`.replace(/\s+/g, ' ').trim();
      return { phrase: k.phrase, action: k.action, cleanText };
    }
  }
  return null;
}

function extractOrderId(text: string): { orderId: string; rest: string } {
  const orderMatch = text.match(ORDER_RE);
  if (!orderMatch) return { orderId: '', rest: text };
  const orderId = (orderMatch[1] || orderMatch[2] || '').trim();
  const rest = text.replace(orderMatch[0], ' ').replace(/\s+/g, ' ').trim();
  return { orderId, rest };
}

export function extractDueAmount(text: string): { amountDisplay: string; matchedRaw: string; rest: string } {
  const padded = ` ${text} `;

  const currMatch = padded.match(CURRENCY_AMOUNT_RE);
  if (currMatch) {
    const matchedRaw = currMatch[1];
    return {
      amountDisplay: formatAmount(matchedRaw),
      matchedRaw,
      rest: text.replace(matchedRaw, ' ').replace(/\s+/g, ' ').trim(),
    };
  }

  const ctxMatch = padded.match(CONTEXT_AMOUNT_RE);
  if (ctxMatch) {
    const matchedRaw = ctxMatch[1];
    return {
      amountDisplay: formatAmount(matchedRaw),
      matchedRaw,
      rest: text.replace(ctxMatch[0].trim(), ' ').replace(/\s+/g, ' ').trim(),
    };
  }

  const trailMatch = padded.match(TRAILING_CONTEXT_AMOUNT_RE);
  if (trailMatch) {
    const matchedRaw = trailMatch[1];
    return {
      amountDisplay: formatAmount(matchedRaw),
      matchedRaw,
      rest: text.replace(matchedRaw, ' ').replace(/\s+/g, ' ').trim(),
    };
  }

  const bareMatch = padded.match(BARE_NUMBER_RE);
  if (bareMatch) {
    const matchedRaw = bareMatch[1];
    return {
      amountDisplay: formatAmount(matchedRaw),
      matchedRaw,
      rest: text.replace(matchedRaw, ' ').replace(/\s+/g, ' ').trim(),
    };
  }

  return { amountDisplay: '', matchedRaw: '', rest: text };
}

function cleanFillerWords(text: string): string {
  return text
    .replace(/\b(?:amount\s+of|of|to|for|send|please|plz|pls)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
    .slice(0, 140);
}

function stripConfirmationModifier(text: string): {
  cleaned: string;
  confirmOverride?: OwnerConfirmPreference;
} {
  let cleaned = text;
  let confirmOverride: OwnerConfirmPreference | undefined;
  if (/\b(?:no confirm|without confirm|send now|instant send)\b/i.test(cleaned)) {
    confirmOverride = 'never';
    cleaned = cleaned.replace(/\b(?:no confirm|without confirm|send now|instant send)\b/gi, ' ');
  } else if (/\b(?:confirm first|ask confirm|preview first)\b/i.test(cleaned)) {
    confirmOverride = 'always';
    cleaned = cleaned.replace(/\b(?:confirm first|ask confirm|preview first)\b/gi, ' ');
  }
  return { cleaned: cleaned.replace(/[^\S\r\n]+/g, ' ').trim(), confirmOverride };
}

function splitChainedClauses(rawText: string): string[] {
  // Split on newlines, semicolons, pipes, "&&", or " then " between separate requests
  return String(rawText || '')
    .split(/\r?\n+|\s*;\s*|\s*\|\s*|\s*&&\s*|\s+\bthen\b\s+/i)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 20);
}

/**
 * Parse a confirmation reply sent by the owner in self-chat.
 * Supports: "YES", "CONFIRM", "OK", "SEND", "YES 500" (updates missing amount),
 * or "NO", "CANCEL", "STOP", "NOT REQUIRED".
 */
export function parseOwnerConfirmationDecision(
  rawText: string
): { decision: 'CONFIRM' | 'CANCEL'; amountOverride?: string } | null {
  const clean = String(rawText || '')
    .trim()
    .replace(/^[✅☑️👍✔️❌🚫\s]+|[.!?,;\s]+$/g, '')
    .toLowerCase();
  if (!clean || clean.length > 60) return null;

  if (
    /^(?:no|n|nope|cancel|cancelled|reject|rejected|decline|declined|deny|stop|abort|skip|discard|nah|nahi|mat bhejo|not required|dont send|don't send)$/i.test(
      clean
    )
  ) {
    return { decision: 'CANCEL' };
  }

  const confirmWithAmt =
    /^(?:yes|y|yeah|yep|ok|okay|confirm|confirmed|confirm\s*[\/&]\s*send|send|send now|go|go ahead|ha|haan|ji|proceed|approve)\s+(?:amount\s*(?:of\s*)?)?((?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)?\s*\d[\d,]*(?:\.\d{1,2})?)$/i.exec(
      clean
    );
  if (confirmWithAmt) {
    return { decision: 'CONFIRM', amountOverride: formatAmount(confirmWithAmt[1]) };
  }

  if (
    /^(?:yes|y|yeah|yep|ok|okay|confirm|confirmed|confirm\s*[\/&]\s*send|send|send now|go|go ahead|ha|haan|ji|proceed|done|approve)$/i.test(
      clean
    )
  ) {
    return { decision: 'CONFIRM' };
  }

  return null;
}

export function buildOwnerBatchConfirmationPrompt(
  commands: ParsedOwnerCommand[],
  currencyCode = 'INR',
  options?: {
    previewBodies?: string[];
    orderIds?: string[];
  }
): string {
  const defaultBodyFor = (c: ParsedOwnerCommand, idx: number): string => {
    const provided = options?.previewBodies?.[idx]?.trim();
    if (provided) return provided;
    const action = c.action === 'HELP' ? 'PAYMENT_REQUEST' : c.action;
    const meta = FOLLOWUP_TRIGGER_META[action];
    const orderId = options?.orderIds?.[idx] || c.order_id || 'ORD-NEW';
    const amt = formatAmountWithCurrency(c.amount_display, currencyCode);
    return renderFollowupTemplate({
      template: meta.defaultTemplate,
      customerName: 'Customer',
      orderId,
      productName: c.note || (action === 'PAYMENT_REQUEST' ? 'Payment Reminder' : 'Order Item'),
      amountDisplay: amt,
    });
  };

  const single = commands.length === 1;
  if (single) {
    const c = commands[0];
    const action = c.action === 'HELP' ? 'PAYMENT_REQUEST' : c.action;
    const label = OWNER_COMMAND_LABELS[action];
    const amt = c.amount_display
      ? ` · Due ${formatAmountWithCurrency(c.amount_display, currencyCode)}`
      : action === 'PAYMENT_REQUEST'
        ? ' · Amount not specified'
        : '';
    const ord = options?.orderIds?.[0] || c.order_id;
    const ordPart = ord ? ` · #${ord}` : '';
    const bodyText = defaultBodyFor(c, 0);
    const needsAmtHint = action === 'PAYMENT_REQUEST' && !c.amount_display;
    const replyLine = needsAmtHint
      ? 'Tap *Confirm / Send* (or reply *YES* / *YES 500*) to send, or tap *Reject* to discard.'
      : 'Tap *Confirm / Send* (or reply *YES*) to send, or tap *Reject* to discard.';

    return [
      `📋 Confirm sending to +${c.target_phone}`,
      `${label}${amt}${ordPart}`,
      '',
      '*Message body:*',
      bodyText,
      '',
      replyLine,
    ].join('\n');
  }

  const lines = commands.map((c, idx) => {
    const action = c.action === 'HELP' ? 'PAYMENT_REQUEST' : c.action;
    const label = OWNER_COMMAND_LABELS[action];
    const amt = c.amount_display
      ? ` · Due ${formatAmountWithCurrency(c.amount_display, currencyCode)}`
      : action === 'PAYMENT_REQUEST'
        ? ' · Amount not specified'
        : '';
    const ord = options?.orderIds?.[idx] || c.order_id;
    const ordPart = ord ? ` · #${ord}` : '';
    const rawBody = defaultBodyFor(c, idx).replace(/\s*\n+\s*/g, ' ').trim();
    const maxPerBody = commands.length <= 3 ? 220 : 120;
    const shortBody = rawBody.length > maxPerBody ? `${rawBody.slice(0, maxPerBody - 1)}…` : rawBody;
    return `${idx + 1}. +${c.target_phone} · ${label}${amt}${ordPart}\n   Body: ${shortBody}`;
  });

  const needsAmtHint = commands.some((c) => c.action === 'PAYMENT_REQUEST' && !c.amount_display);
  const replyLine = needsAmtHint
    ? 'Tap *Confirm / Send* (or reply *YES* / *YES 500*) to send, or tap *Reject* to discard.'
    : 'Tap *Confirm / Send* (or reply *YES*) to send, or tap *Reject* to discard.';

  return [
    `📋 Confirm sending to ${commands.length} customers:`,
    ...lines,
    '',
    replyLine,
  ].join('\n');
}

export function shouldConfirmOwnerCommandBatch(
  commands: ParsedOwnerCommand[],
  effectiveMode: OwnerConfirmPreference = 'smart'
): boolean {
  if (effectiveMode === 'never') return false;
  if (effectiveMode === 'always') return true;
  return (
    commands.length > 1 ||
    commands.some((c) => c.inferred_action || c.action === 'PAYMENT_REQUEST' || c.action === 'HELP')
  );
}

/**
 * Parse a single or multi-message chained owner command with context inheritance.
 */
export function parseOwnerCommandChain(
  rawText: string,
  opts: { chat: OwnerChatKind; ownerDigits?: string; chatDigits?: string }
): OwnerCommandChainResult {
  const raw = String(rawText || '').trim();
  if (!raw || raw.length > 2000) return { kind: 'not_command' };
  if (isBotEchoMessage(raw)) return { kind: 'not_command' };

  const slashed = raw.startsWith('/');
  if (opts.chat === 'customer' && !slashed) return { kind: 'not_command' };

  const ownerDigits = (opts.ownerDigits || '').replace(/\D/g, '');
  const chatDigits = (opts.chatDigits || '').replace(/\D/g, '');

  const mod = stripConfirmationModifier(slashed ? raw.slice(1).trimStart() : raw);
  const clauses = splitChainedClauses(mod.cleaned);
  if (clauses.length === 0) return { kind: 'not_command' };

  const commands: ParsedOwnerCommand[] = [];
  const errors: OwnerChainClauseError[] = [];

  // Shared context inherited by subsequent phone-only lines in a chained batch
  let carriedContext: {
    action: FollowupTriggerType;
    keyword: string;
    amount_display: string;
    order_id: string;
    note: string;
  } | null = null;

  for (const clause of clauses) {
    const cleanClause = clause.startsWith('/') ? clause.slice(1).trimStart() : clause;
    const lower = cleanClause.toLowerCase();

    // Check HELP as standalone keyword at start
    if (lower === 'help' || lower === 'commands') {
      if (clauses.length === 1) return { kind: 'help' };
      continue;
    }

    // 1. Extract all phone spans in this clause accurately
    const phones = opts.chat === 'customer' ? [] : extractAllPhoneSpans(cleanClause, ownerDigits);

    // Strip phones out to inspect command words, order ID, amount, and note cleanly
    let textWithoutPhones = cleanClause;
    // Remove spans right-to-left to preserve indices
    for (let k = phones.length - 1; k >= 0; k -= 1) {
      const sp = phones[k];
      textWithoutPhones = `${textWithoutPhones.slice(0, sp.start)} ${textWithoutPhones.slice(sp.end)}`;
    }
    textWithoutPhones = textWithoutPhones.replace(/\s+/g, ' ').trim();

    // 2. Detect intent keyword anywhere in the clause (not just at index 0)
    const keywordHit = detectKeywordAnywhere(textWithoutPhones);
    const workText = keywordHit ? keywordHit.cleanText : textWithoutPhones;

    const { orderId, rest: afterOrder } = extractOrderId(workText);
    const { amountDisplay, rest: afterAmount } = extractDueAmount(afterOrder);
    const note = cleanFillerWords(afterAmount);

    if (opts.chat === 'customer') {
      if (!keywordHit && phones.length === 0) {
        continue;
      }
      if (!chatDigits) {
        errors.push({ raw_clause: clause, keyword: keywordHit?.phrase || 'pay', error: 'MISSING_PHONE' });
        continue;
      }
      const action: FollowupTriggerType =
        keywordHit && keywordHit.action !== 'HELP' ? keywordHit.action : 'PAYMENT_REQUEST';
      commands.push({
        action,
        keyword: keywordHit?.phrase || 'pay',
        explicit_keyword: Boolean(keywordHit),
        inferred_action: !keywordHit,
        target_phone: chatDigits,
        amount_display: amountDisplay,
        order_id: orderId,
        note,
        raw_clause: clause,
      });
      continue;
    }

    // Self-chat ("Message yourself")
    if (phones.length === 0) {
      // Check if an unparsed suspicious digit cluster exists (e.g. "pay 12345" -> INVALID_PHONE)
      const invalidDigitsToken = workText
        .replace(amountDisplay, '')
        .match(/\b\d{5,9}\b|\+\d{3,7}\b/);

      if (keywordHit && keywordHit.action !== 'HELP') {
        // Might be a header context line in a multi-line message (e.g. "payment due amount of 100\n9674222014\n9876543210")
        if (clauses.length > 1 && commands.length === 0) {
          carriedContext = {
            action: keywordHit.action,
            keyword: keywordHit.phrase,
            amount_display: amountDisplay,
            order_id: orderId,
            note,
          };
          continue;
        }
        errors.push({
          raw_clause: clause,
          keyword: keywordHit.phrase,
          error: invalidDigitsToken ? 'INVALID_PHONE' : 'MISSING_PHONE',
        });
      } else if (invalidDigitsToken && (slashed || amountDisplay || carriedContext)) {
        errors.push({
          raw_clause: clause,
          keyword: carriedContext?.keyword || 'pay',
          error: 'INVALID_PHONE',
        });
      }
      continue;
    }

    // We found 1 or more valid mobile numbers in this clause!
    // Only phone-only/keyword-less lines inherit carriedContext from an earlier header or command.
  const prevContext: {
    action: FollowupTriggerType;
    keyword: string;
    amount_display: string;
    order_id: string;
    note: string;
  } | null = carriedContext;
  const inheritFromHeader: boolean = !keywordHit && prevContext !== null;
    const effectiveAction: FollowupTriggerType =
      keywordHit && keywordHit.action !== 'HELP'
        ? keywordHit.action
        : inheritFromHeader && prevContext
          ? prevContext.action
          : 'PAYMENT_REQUEST';
    const effectiveKeyword: string =
      keywordHit?.phrase || (inheritFromHeader && prevContext ? prevContext.keyword : amountDisplay ? 'due' : 'auto');
    const effectiveAmount: string =
      amountDisplay || (inheritFromHeader && prevContext ? prevContext.amount_display : '');
    const effectiveOrderId: string =
      orderId || (inheritFromHeader && prevContext ? prevContext.order_id : '');
    const effectiveNote: string =
      note || (inheritFromHeader && prevContext ? prevContext.note : '');

    // Update carried context for subsequent bare-phone lines
    if (keywordHit || amountDisplay) {
      carriedContext = {
        action: effectiveAction,
        keyword: effectiveKeyword,
        amount_display: effectiveAmount,
        order_id: effectiveOrderId,
        note: effectiveNote,
      };
    }

    for (const phone of phones) {
      if (!phone.normalized) {
        errors.push({ raw_clause: clause, keyword: effectiveKeyword, error: 'INVALID_PHONE' });
        continue;
      }
      commands.push({
        action: effectiveAction,
        keyword: effectiveKeyword,
        explicit_keyword: Boolean(keywordHit),
        inferred_action: !keywordHit,
        target_phone: phone.normalized,
        amount_display: effectiveAmount,
        order_id: effectiveOrderId,
        note: effectiveNote,
        raw_clause: clause,
      });
    }
  }

  // Deduplicate identical destination + action + amount entries within the same message
  const deduped: ParsedOwnerCommand[] = [];
  const seen = new Set<string>();
  for (const c of commands) {
    const key = `${c.target_phone}:${c.action}:${c.amount_display}:${c.order_id}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(c);
    }
  }

  if (deduped.length === 0 && errors.length === 0) {
    return { kind: 'not_command' };
  }

  if (deduped.length === 0 && errors.length > 0) {
    const firstErr = errors[0];
    return {
      kind: 'error',
      keyword: firstErr.keyword,
      error: firstErr.error,
      help_prompt: ownerCommandErrorText(firstErr.keyword, firstErr.error),
    };
  }

  return {
    kind: 'chain',
    commands: deduped,
    errors,
    confirm_override: mod.confirmOverride,
    self_confirmation_text: buildOwnerBatchConfirmationPrompt(deduped),
  };
}

/**
 * Single-command backwards-compatible entry point.
 */
export function parseOwnerCommand(
  rawText: string,
  opts: { chat: OwnerChatKind; ownerDigits?: string; chatDigits?: string }
): OwnerCommandParseResult {
  const chain = parseOwnerCommandChain(rawText, opts);
  if (chain.kind === 'not_command') return { kind: 'not_command' };
  if (chain.kind === 'help') {
    return {
      kind: 'command',
      command: {
        action: 'HELP',
        keyword: 'help',
        explicit_keyword: true,
        inferred_action: false,
        target_phone: '',
        amount_display: '',
        order_id: '',
        note: '',
      },
    };
  }
  if (chain.kind === 'error') {
    return {
      kind: 'error',
      keyword: chain.keyword,
      error: chain.error,
      help_prompt: chain.help_prompt,
    };
  }
  return {
    kind: 'command',
    command: chain.commands[0],
  };
}

export function ownerCommandHelpText(): string {
  return [
    '🤖 Owner commands & supported formats',
    '',
    'In this "Message yourself" chat, use any natural format:',
    '• 9674222014 payment due amount of 100',
    '• 9674222014 qr 100 (or send qr 9674222014 ₹500)',
    '• +91 96742 22014 ₹500 #ORD12',
    '• +91 9674222014 (asks YES/CANCEL confirmation before sending)',
    '• pay 98765 43210 ₹500 #ORD12 shoes',
    '• remind 98765 43210 / review 98765 43210 / delivered 98765 43210',
    '',
    'Chain multiple customers in one message (new line or ";"):',
    '• 9674222014 payment due amount of 100\\n+91 96742 22014 due 250',
    '',
    'When asked to confirm, reply YES to send to destination or CANCEL to discard.',
    'Inside a customer chat, start with "/": /pay 500 #ORD12',
  ].join('\n');
}

export function ownerCommandErrorText(keyword: string, error: 'MISSING_PHONE' | 'INVALID_PHONE'): string {
  const why =
    error === 'INVALID_PHONE'
      ? 'That mobile number does not look valid (needs 10 digits or +country code).'
      : 'Please include a valid customer mobile number.';
  return [
    `⚠️ ${why}`,
    `Try: 9674222014 ${keyword === 'due' ? 'payment due amount of 100' : keyword + ' amount of 500'}`,
    'Or: +91 96742 22014 ₹500',
    'Send "help" to see all formats.',
  ].join('\n');
}
