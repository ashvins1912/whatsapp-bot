import type { ChannelType } from './quotaRules';

export interface ChannelMetaInfo {
  type: ChannelType;
  label: string;
  shortLabel: string;
  description: string;
}

export const CHANNEL_META: Record<ChannelType, ChannelMetaInfo> = {
  WHATSAPP_GOWA: {
    type: 'WHATSAPP_GOWA',
    label: 'WhatsApp (GOWA)',
    shortLabel: 'WhatsApp',
    description: 'Multi-device QR pairing via go-whatsapp-web-multidevice.',
  },
  TELEGRAM: {
    type: 'TELEGRAM',
    label: 'Telegram Bot',
    shortLabel: 'Telegram',
    description: 'Connect any @BotFather token with webhook secret verification.',
  },
  INSTAGRAM: {
    type: 'INSTAGRAM',
    label: 'Instagram DM',
    shortLabel: 'Instagram',
    description: 'Connect Meta Instagram Messaging API with HMAC signature verification.',
  },
  WEB_WIDGET: {
    type: 'WEB_WIDGET',
    label: 'Web Chat Widget',
    shortLabel: 'Web UI',
    description: 'Embeddable live website chat bubble powered by your quota & AI rules.',
  },
};

export interface ChannelCredentialsConfig {
  telegram_bot_token?: string;
  telegram_webhook_secret?: string;
  instagram_page_id?: string;
  instagram_access_token?: string;
  instagram_verify_token?: string;
  instagram_app_secret?: string;
  allowed_origins?: string;
  widget_title?: string;
  widget_greeting?: string;
}

export interface RedactedChannelSummary {
  has_telegram_token: boolean;
  telegram_secret_set: boolean;
  has_instagram_token: boolean;
  has_instagram_secret: boolean;
  instagram_verify_token_set: boolean;
  instagram_page_id: string;
  allowed_origins: string;
  widget_title: string;
  widget_greeting: string;
}

export function redactChannelConfig(cfg: ChannelCredentialsConfig): RedactedChannelSummary {
  return {
    has_telegram_token: Boolean(cfg.telegram_bot_token?.trim()),
    telegram_secret_set: Boolean(cfg.telegram_webhook_secret?.trim()),
    has_instagram_token: Boolean(cfg.instagram_access_token?.trim()),
    has_instagram_secret: Boolean(cfg.instagram_app_secret?.trim()),
    instagram_verify_token_set: Boolean(cfg.instagram_verify_token?.trim()),
    instagram_page_id: cfg.instagram_page_id || '',
    allowed_origins: cfg.allowed_origins || '*',
    widget_title: cfg.widget_title || 'Support Chat',
    widget_greeting: cfg.widget_greeting || 'Hi! How can we help you today?',
  };
}

export function parseAllowedOrigins(rawCsv: string): string[] {
  return rawCsv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isOriginAllowed(originHeader: string | undefined, allowedOriginsCsv: string): boolean {
  const list = parseAllowedOrigins(allowedOriginsCsv || '*');
  if (list.length === 0 || list.includes('*')) return true;
  if (!originHeader) return false;
  try {
    const normalizedOrigin = new URL(originHeader).origin.toLowerCase();
    return list.some((entry) => {
      try {
        return new URL(entry).origin.toLowerCase() === normalizedOrigin;
      } catch {
        return entry.toLowerCase() === normalizedOrigin;
      }
    });
  } catch {
    return false;
  }
}

export function buildWebWidgetEmbedSnippet(origin: string, channelSlug: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanSlug = channelSlug.replace(/[^a-zA-Z0-9_-]/g, '');
  return `<script src="${cleanOrigin}/widget.js" data-channel="${cleanSlug}" async></script>`;
}
