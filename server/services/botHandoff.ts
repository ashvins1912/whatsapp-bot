import {
  assignBotToChat,
  claimDueUnansweredAssignments,
  clearPendingIncomingMessage,
  getPendingMessageForReply,
  listPendingUnansweredChats,
  type PublicPrivacyStatus,
} from './privacyStateStore';
import { processInbound } from './inbound';
import { resolveLocalCurrencyCode } from '../../src/lib/geoCurrency';

export interface ReplyPendingResult {
  contactKey: string;
  scopeKey: string;
  replied: boolean;
  reason: string;
}

/**
 * Assigns the bot to a contact and optionally triggers an immediate reply to
 * their last seen/waiting unanswered message through the full inbound pipeline.
 */
export async function assignAndOptionallyReply(params: {
  tenantKey: string;
  scopeKey: string;
  contactKey: string;
  mode: 'new_only' | 'reply_and_new';
  durationMinutes?: number;
  assignedBy?: 'owner_command' | 'dashboard' | 'auto_timeout';
  triggerId?: string;
}): Promise<ReplyPendingResult> {
  const { tenantKey, scopeKey, contactKey, mode, durationMinutes, assignedBy, triggerId } = params;
  assignBotToChat(tenantKey, scopeKey, contactKey, {
    mode,
    durationMinutes,
    assignedBy: assignedBy || 'owner_command',
  });

  if (mode !== 'reply_and_new') {
    return {
      contactKey,
      scopeKey,
      replied: false,
      reason: 'ASSIGNED_NEW_ONLY',
    };
  }

  // Only WhatsApp channel scopes can dispatch an outbound WhatsApp reply.
  if (!scopeKey || scopeKey === 'assistant') {
    return {
      contactKey,
      scopeKey,
      replied: false,
      reason: 'ASSIGNED_NO_CHANNEL',
    };
  }

  const pending = getPendingMessageForReply(tenantKey, scopeKey, contactKey);
  if (!pending) {
    return {
      contactKey,
      scopeKey,
      replied: false,
      reason: 'ASSIGNED_NO_PENDING_MESSAGE',
    };
  }

  const syntheticId = `bot-assign:${triggerId || Date.now()}:${contactKey}`;
  const res = await processInbound({
    device: scopeKey,
    id: syntheticId,
    sender: contactKey,
    message: pending.lastMessageText,
    currency: resolveLocalCurrencyCode({ phoneDigits: contactKey }),
  });

  const sent = res.body?.sent === true;
  if (sent) {
    clearPendingIncomingMessage(tenantKey, scopeKey, contactKey);
  }
  return {
    contactKey,
    scopeKey,
    replied: sent,
    reason: sent ? 'REPLIED_TO_SEEN_MESSAGE' : String(res.body?.reason || res.body?.error || 'SKIPPED'),
  };
}

/**
 * Safely assigns & replies to up to `maxBatch` currently waiting unanswered chats.
 */
export async function assignAndReplyAllPending(params: {
  tenantKey: string;
  scopeKey?: string;
  maxBatch?: number;
  triggerId?: string;
}): Promise<{
  totalWaiting: number;
  processed: number;
  repliedCount: number;
  results: ReplyPendingResult[];
}> {
  const maxBatch = Math.min(20, Math.max(1, params.maxBatch ?? 10));
  const waiting = listPendingUnansweredChats(params.tenantKey).filter(
    (c) => !params.scopeKey || c.scopeKey === params.scopeKey
  );
  const batch = waiting.slice(0, maxBatch);
  const results: ReplyPendingResult[] = [];
  let repliedCount = 0;

  for (let i = 0; i < batch.length; i += 1) {
    const item = batch[i];
    const r = await assignAndOptionallyReply({
      tenantKey: params.tenantKey,
      scopeKey: item.scopeKey,
      contactKey: item.contactKey,
      mode: 'reply_and_new',
      assignedBy: 'owner_command',
      triggerId: `${params.triggerId || Date.now()}-${i}`,
    });
    if (r.replied) repliedCount += 1;
    results.push(r);
  }

  return {
    totalWaiting: waiting.length,
    processed: batch.length,
    repliedCount,
    results,
  };
}

/**
 * Formats a concise, privacy-safe summary of waiting and bot-assigned contacts.
 * Raw message text is never included.
 */
export function formatPendingChatsSummary(status: PublicPrivacyStatus): string {
  const now = Date.now();
  const fmtAge = (iso: string) => {
    const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
    if (mins < 1) return '<1m';
    if (mins < 60) return `${mins}m`;
    return `${Math.round(mins / 60)}h`;
  };

  const lines: string[] = [];
  if (status.waitingChats.length === 0) {
    lines.push('Waiting unanswered chats: 0');
  } else {
    lines.push(`Waiting unanswered chats (${status.waitingChats.length}):`);
    for (const item of status.waitingChats.slice(0, 10)) {
      lines.push(
        `• +${item.contactKey.replace(/^\+/, '')} (${item.messageCount} msg, ${fmtAge(item.waitingSince)} ago)`
      );
    }
  }

  if (status.assignedChats.length > 0) {
    lines.push(`\nBot-assigned chats (${status.assignedChats.length}):`);
    for (const item of status.assignedChats.slice(0, 10)) {
      const modeLabel = item.mode === 'reply_and_new' ? 'seen+new' : 'new only';
      lines.push(`• +${item.contactKey.replace(/^\+/, '')} (${modeLabel})`);
    }
  }

  lines.push(
    '\nCommands: "bot reply +91...", "assign bot +91... new", "assign all pending", "unassign bot +91...".'
  );
  return lines.join('\n');
}

/**
 * Background sweep invoked periodically to auto-assign unanswered chats whose
 * wait time reached the tenant's configured `autoAssignAfterMinutes` delay.
 */
export async function sweepUnansweredAssignments(
  now = Date.now(),
  dispatcher: typeof assignAndOptionallyReply = assignAndOptionallyReply
): Promise<number> {
  const due = claimDueUnansweredAssignments(now);
  let assignedCount = 0;
  for (const item of due) {
    try {
      if (!item.scopeKey || item.scopeKey === 'assistant') continue;
      await dispatcher({
        tenantKey: item.tenantKey,
        scopeKey: item.scopeKey,
        contactKey: item.contactKey,
        mode: 'reply_and_new',
        assignedBy: 'auto_timeout',
        triggerId: `auto:${now}:${item.lastMessageId}`,
      });
      assignedCount += 1;
    } catch (err) {
      console.warn('Auto-assign unanswered sweep error:', err);
    }
  }
  return assignedCount;
}

export function startAutoAssignSweepWorker(intervalMs = 30_000): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void sweepUnansweredAssignments()
      .catch(() => {})
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
