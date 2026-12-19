import { createHmac } from 'node:crypto';
import type { KeywordRule } from '../../src/lib/quotaRules';
import type { InteractiveReplyOption } from '../../src/lib/affectiveEngine';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';
import {
  canonicalizeConversationalText,
  matchConversationalIntent,
} from '../../src/lib/conversationalAssistant';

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
}) {
  const cleanText = stripLinksFromMessageText(params.text);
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

  const buttons: QuickReplyButton[] = chosen.map((r) => ({
    name: 'quick_reply',
    params: {
      display_text: Array.from(r.trigger.replace(/[\r\n\t]+/g, ' ').trim())
        .slice(0, 20)
        .join(''),
      id: selectionId(params.scope, r),
    },
  }));

  const canAttachNativeButtons =
    params.native && buttons.length > 0 && Buffer.byteLength(cleanText, 'utf8') <= 4096;

  if (canAttachNativeButtons) {
    return {
      body: cleanText || 'Choose an option below:',
      buttons,
    };
  }

  // Plain-text fallback when native buttons are unavailable or oversized: never embed links.
  const lines = chosen.map((r) => '• ' + r.trigger.replace(/[\r\n\t]+/g, ' ').trim());
  const body = lines.length
    ? [cleanText, 'Reply with a keyword:', ...lines].filter(Boolean).join('\n\n')
    : cleanText;
  return { body, buttons: [] as QuickReplyButton[] };
}
