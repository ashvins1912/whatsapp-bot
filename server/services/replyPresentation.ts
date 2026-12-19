import { createHmac } from 'node:crypto';
import type { KeywordRule } from '../../src/lib/quotaRules';
import {
  getFallbackQuickOptionCatalog,
  type InteractiveReplyOption,
} from '../../src/lib/affectiveEngine';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';
import {
  canonicalizeConversationalText,
  getConversationalQuickReplyCatalog,
  matchConversationalIntent,
} from '../../src/lib/conversationalAssistant';
import { getOttQuickReplyCatalog } from '../../src/lib/ottRecommendations';

export type QuickReplyButton = {
  name: 'quick_reply';
  params: { display_text: string; id: string };
};

export type ButtonOperationKind =
  | 'pay_upi'
  | 'pay_qr'
  | 'pay_bank'
  | 'pay_cod'
  | 'followup_confirm_ok'
  | 'followup_paid'
  | 'followup_need_help'
  | 'owner_confirm'
  | 'owner_cancel';

type Scope = { device: string; sender: string; key: string };

const pickable = (rules: KeywordRule[]) => rules.filter((r) => r.trigger.trim() && r.reply.trim());

const selectionId = (scope: Scope, rule: KeywordRule) =>
  'rw1_' +
  createHmac('sha256', scope.key)
    .update(
      JSON.stringify([
        'text-reply-v1',
        scope.device,
        scope.sender,
        rule.id,
        rule.trigger,
        rule.reply,
        rule.matchType,
      ])
    )
    .digest('base64url')
    .slice(0, 24);

export function operationSelectionId(
  scope: Scope,
  op: { kind: ButtonOperationKind; taskId?: string }
): string {
  return (
    'rw1_' +
    createHmac('sha256', scope.key)
      .update(JSON.stringify(['op-v1', scope.device, scope.sender, op.kind, op.taskId || '']))
      .digest('base64url')
      .slice(0, 24)
  );
}

const ALL_OPERATION_KINDS: ButtonOperationKind[] = [
  'pay_upi',
  'pay_qr',
  'pay_bank',
  'pay_cod',
  'followup_confirm_ok',
  'followup_paid',
  'followup_need_help',
  'owner_confirm',
  'owner_cancel',
];

export function resolveButtonOperation(
  scope: Scope,
  id: string,
  taskIds: string[] = []
): { kind: ButtonOperationKind; taskId?: string } | undefined {
  for (const kind of ALL_OPERATION_KINDS) {
    if (operationSelectionId(scope, { kind }) === id) {
      return { kind };
    }
    for (const taskId of taskIds) {
      if (operationSelectionId(scope, { kind, taskId }) === id) {
        return { kind, taskId };
      }
    }
  }
  return undefined;
}

export function resolveReplyChoice(rules: KeywordRule[], scope: Scope, id: string) {
  return pickable(rules).find((r) => selectionId(scope, r) === id);
}

export function quickOptionSelectionId(scope: Scope, payload: string): string {
  const normalized = payload.normalize('NFKC').trim().toLowerCase();
  return (
    'rwo1_' +
    createHmac('sha256', scope.key)
      .update(JSON.stringify(['opt-v1', scope.device, scope.sender, normalized]))
      .digest('base64url')
      .slice(0, 24)
  );
}

function getAllowedQuickOptionPayloads(): Array<{ label: string; payload: string }> {
  const seen = new Set<string>();
  const all: Array<{ label: string; payload: string }> = [];
  for (const opt of getFallbackQuickOptionCatalog()) {
    const key = opt.payload.normalize('NFKC').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    all.push({ label: opt.label, payload: opt.payload });
  }
  for (const qr of getConversationalQuickReplyCatalog()) {
    const key = qr.text.normalize('NFKC').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    all.push({ label: qr.label, payload: qr.text });
  }
  for (const qr of getOttQuickReplyCatalog()) {
    const key = qr.text.normalize('NFKC').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    all.push({ label: qr.label, payload: qr.text });
  }
  return all;
}

export function resolveQuickOptionChoice(
  scope: Scope,
  id: string
): { label: string; payload: string } | undefined {
  if (!id || !id.startsWith('rwo1_')) return undefined;
  return getAllowedQuickOptionPayloads().find(
    (opt) => quickOptionSelectionId(scope, opt.payload) === id
  );
}

// Remove Markdown hyperlinks and raw http(s)/wa.me URLs from outbound message text.
// All interactive actions are delivered via button operations instead of links.
export function stripLinksFromMessageText(text: string): string {
  return text
    .replace(/\[([^\]\r\n]+)\]\((https?:\/\/[^\s)]+)\)/gi, '$1')
    .replace(/\b(?:https?:\/\/|wa\.me\/)[^\s<>"\x27)]+/gi, '')
    .replace(/:\s*(?=\n|$)/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Strips arbitrary URLs (checkout/payment/wa.me links) while keeping verified
 * https://news.google.com/ article links clickable for Google News replies.
 */
export function preserveGoogleNewsLinks(text: string): string {
  const saved: string[] = [];
  const tokenized = text.replace(/https:\/\/news\.google\.com\/[^\s<>"\x27)]+/gi, (match) => {
    const clean = match.replace(/[.,;:!?]+$/, '');
    const trailing = match.slice(clean.length);
    const token = `__GNEWS_LINK_${saved.length}__`;
    saved.push(clean);
    return `${token}${trailing}`;
  });
  let stripped = stripLinksFromMessageText(tokenized);
  saved.forEach((url, idx) => {
    stripped = stripped.replace(`__GNEWS_LINK_${idx}__`, url);
  });
  return stripped.trim();
}

// Backwards-compatible export alias used by existing imports; strips URLs instead of emitting raw links.
export function whatsappPlainLinks(text: string) {
  return stripLinksFromMessageText(text);
}

export function presentWhatsAppReply(params: {
  text: string;
  rules: KeywordRule[];
  options?: InteractiveReplyOption[];
  scope: Scope;
  enabled: boolean;
  native: boolean;
  businessPhone?: string;
  choices?: boolean;
  activeTrigger?: string;
  allowNewsLinks?: boolean;
}) {
  const cleanText = params.allowNewsLinks
    ? preserveGoogleNewsLinks(params.text)
    : stripLinksFromMessageText(params.text);
  if (!params.enabled) {
    return { body: cleanText, buttons: [] as QuickReplyButton[] };
  }

  const maxChoices = 3;
  const available = pickable(params.rules);
  const activeCanon = canonicalizeConversationalText(params.activeTrigger || '');
  const activeMoment = params.activeTrigger
    ? matchConversationalIntent(params.activeTrigger).moment
    : null;

  // Generated options are hints, not executable commands. Rank actual configured
  // triggers using intelligent + conversational Hinglish/English matching.
  const preferred = (params.options || [])
    .map((o) => {
      const exactOrIntelligent = matchKeywordIntelligent(o.payload, available).rule;
      if (exactOrIntelligent) return exactOrIntelligent;
      const optMoment = matchConversationalIntent(o.payload).moment;
      if (optMoment && optMoment !== 'open_chat') {
        return available.find((r) => matchConversationalIntent(r.trigger).moment === optMoment) || null;
      }
      return null;
    })
    .filter((r): r is KeywordRule => !!r);

  const seen = new Set<string>();
  const dedupedAll = [...preferred, ...available].filter((r) => {
    const k = r.trigger.normalize('NFKC').trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Avoid echoing the exact social trigger button the customer just sent when other rules exist
  const filtered = dedupedAll.filter((r) => {
    if (!activeCanon) return true;
    const ruleCanon = canonicalizeConversationalText(r.trigger);
    if (ruleCanon === activeCanon) return false;
    if (activeMoment && activeMoment !== 'open_chat') {
      const ruleMoment = matchConversationalIntent(r.trigger).moment;
      if (ruleMoment === activeMoment) return false;
    }
    return true;
  });

  const orderedPool = filtered.length > 0 ? [...filtered, ...dedupedAll.filter((r) => !filtered.includes(r))] : dedupedAll;
  const chosen = params.choices === false ? [] : orderedPool.slice(0, maxChoices);

  const ruleButtons: QuickReplyButton[] = chosen.map((r) => ({
    name: 'quick_reply',
    params: {
      display_text: Array.from(r.trigger.replace(/[\r\n\t]+/g, ' ').trim())
        .slice(0, 20)
        .join(''),
      id: selectionId(params.scope, r),
    },
  }));

  const usedLabels = new Set(
    chosen.map((r) => r.trigger.normalize('NFKC').trim().toLowerCase())
  );
  const usedCanons = new Set(
    chosen.map((r) => canonicalizeConversationalText(r.trigger))
  );
  const fallbackOptionItems: Array<{ label: string; payload: string }> = [];

  if (params.choices !== false && ruleButtons.length < maxChoices && params.options?.length) {
    const allowedSet = new Set(
      getAllowedQuickOptionPayloads().map((item) => item.payload.normalize('NFKC').trim().toLowerCase())
    );
    for (const opt of params.options) {
      if (ruleButtons.length + fallbackOptionItems.length >= maxChoices) break;
      const cleanPayload = (opt.payload || '').trim();
      const cleanLabel = (opt.label || opt.payload || '').replace(/[\r\n\t]+/g, ' ').trim();
      if (!cleanPayload || !cleanLabel) continue;
      const payloadKey = cleanPayload.normalize('NFKC').toLowerCase();
      if (!allowedSet.has(payloadKey)) continue;
      const labelKey = cleanLabel.normalize('NFKC').toLowerCase();
      const optCanon = canonicalizeConversationalText(cleanPayload);
      if (activeCanon && optCanon === activeCanon) continue;
      if (usedLabels.has(labelKey) || usedLabels.has(payloadKey) || (optCanon && usedCanons.has(optCanon))) {
        continue;
      }
      usedLabels.add(labelKey);
      usedLabels.add(payloadKey);
      if (optCanon) usedCanons.add(optCanon);
      fallbackOptionItems.push({ label: cleanLabel, payload: cleanPayload });
    }
  }

  const buttons: QuickReplyButton[] = [
    ...ruleButtons,
    ...fallbackOptionItems.map((opt) => ({
      name: 'quick_reply' as const,
      params: {
        display_text: Array.from(opt.label).slice(0, 20).join(''),
        id: quickOptionSelectionId(params.scope, opt.payload),
      },
    })),
  ];

  const canAttachNativeButtons =
    params.native && buttons.length > 0 && Buffer.byteLength(cleanText, 'utf8') <= 4096;

  if (canAttachNativeButtons) {
    return {
      body: cleanText || 'Choose an option below:',
      buttons,
    };
  }

  // Plain-text fallback when native buttons are unavailable or oversized: never embed links.
  const lines = [
    ...chosen.map((r) => '• ' + r.trigger.replace(/[\r\n\t]+/g, ' ').trim()),
    ...fallbackOptionItems.map((opt) => '• ' + opt.label),
  ];
  const body = lines.length
    ? [cleanText, 'Reply with a keyword:', ...lines].filter(Boolean).join('\n\n')
    : cleanText;
  return { body, buttons: [] as QuickReplyButton[] };
}
