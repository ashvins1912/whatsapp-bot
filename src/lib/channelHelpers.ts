import crypto from 'node:crypto';
export {
  CHANNEL_META,
  buildWebWidgetEmbedSnippet,
  isOriginAllowed,
  parseAllowedOrigins,
  redactChannelConfig,
  type ChannelCredentialsConfig,
  type ChannelMetaInfo,
  type RedactedChannelSummary,
} from './channelMeta';

export function verifyInstagramSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!appSecret.trim()) return true;
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;

  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface ExtractedTelegramUpdate {
  updateId: string;
  chatId: string;
  senderLabel: string;
  text: string;
}

export function extractTelegramUpdate(payload: unknown): ExtractedTelegramUpdate | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;

  const callbackQuery = p.callback_query as Record<string, unknown> | undefined;
  if (callbackQuery && typeof callbackQuery === 'object') {
    const dataText = typeof callbackQuery.data === 'string' ? callbackQuery.data.trim() : '';
    const msg = callbackQuery.message as Record<string, unknown> | undefined;
    const chat = msg?.chat as Record<string, unknown> | undefined;
    const from = callbackQuery.from as Record<string, unknown> | undefined;
    const chatId = chat?.id !== undefined ? String(chat.id) : '';
    if (dataText && chatId) {
      const username = typeof from?.username === 'string' ? `@${from.username}` : '';
      return {
        updateId: p.update_id !== undefined ? String(p.update_id) : crypto.randomUUID(),
        chatId,
        senderLabel: username || `tg:${chatId}`,
        text: dataText.slice(0, 1000),
      };
    }
  }

  const msg = (p.message || p.edited_message) as Record<string, unknown> | undefined;
  if (!msg || typeof msg !== 'object') return null;

  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (!text) return null;

  const chat = msg.chat as Record<string, unknown> | undefined;
  const from = msg.from as Record<string, unknown> | undefined;
  const chatId = chat?.id !== undefined ? String(chat.id) : '';
  if (!chatId) return null;

  const username = typeof from?.username === 'string' ? `@${from.username}` : '';
  const senderLabel = username || `tg:${chatId}`;
  const updateId = p.update_id !== undefined ? String(p.update_id) : crypto.randomUUID();

  return {
    updateId,
    chatId,
    senderLabel,
    text: text.slice(0, 1000),
  };
}

export interface ExtractedInstagramEvent {
  messageId: string;
  senderId: string;
  text: string;
}

export function extractInstagramEvents(payload: unknown): ExtractedInstagramEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as Record<string, unknown>;
  if (!Array.isArray(p.entry)) return [];

  const events: ExtractedInstagramEvent[] = [];
  for (const entry of p.entry) {
    if (!entry || typeof entry !== 'object') continue;
    const messaging = (entry as Record<string, unknown>).messaging;
    if (!Array.isArray(messaging)) continue;

    for (const item of messaging) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      const sender = m.sender as Record<string, unknown> | undefined;
      const msg = m.message as Record<string, unknown> | undefined;
      if (!sender?.id || !msg) continue;
      if (msg.is_echo === true) continue;

      const text = typeof msg.text === 'string' ? msg.text.trim() : '';
      if (!text) continue;

      events.push({
        messageId: typeof msg.mid === 'string' ? msg.mid : crypto.randomUUID(),
        senderId: String(sender.id),
        text: text.slice(0, 1000),
      });
    }
  }
  return events;
}

