import type { ChannelType } from './quotaRules';
import {
  isValidBotResponseLanguage,
  isValidBusinessMode,
  type BotResponseLanguage,
  type BusinessMode,
} from './affectiveEngine';

export interface ChannelMetaInfo {
  type: ChannelType;
  label: string;
  shortLabel: string;
  description: string;
}

export const CHANNEL_META: Record<ChannelType, ChannelMetaInfo> = {
  WHATSAPP_GOWA: {
    type: 'WHATSAPP_GOWA',
    label: 'WhatsApp Business & Personal',
    shortLabel: 'WhatsApp',
    description: 'Scan a quick QR code with your phone to start replying.',
  },
  TELEGRAM: {
    type: 'TELEGRAM',
    label: 'Telegram Bot',
    shortLabel: 'Telegram',
    description: 'Connect your Telegram account using your bot token.',
  },
  INSTAGRAM: {
    type: 'INSTAGRAM',
    label: 'Instagram Messages',
    shortLabel: 'Instagram',
    description: 'Reply to Instagram Direct Messages automatically.',
  },
  WEB_WIDGET: {
    type: 'WEB_WIDGET',
    label: 'Website Chat Box',
    shortLabel: 'Web Chat',
    description: 'Add a friendly live chat bubble right on your website.',
  },
};

export const voiceModes = ['inherit','off','numbered','keyboard','buttons','list','vosk'] as const;
export type VoiceMode = typeof voiceModes[number];
export function isVoiceMode(value: unknown): value is VoiceMode {
  return voiceModes.some(mode=>mode===value);
}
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
  business_mode?: BusinessMode;
  response_language?: BotResponseLanguage;
  web_mic?: boolean;
  voice_mode?: VoiceMode;
  interactive_buttons?: boolean;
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
  business_mode: BusinessMode;
  response_language: BotResponseLanguage;
  voice_mode?: VoiceMode;
  web_mic?: boolean;
  interactive_buttons: boolean;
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
    business_mode: isValidBusinessMode(cfg.business_mode) ? cfg.business_mode : 'support',
    response_language: isValidBotResponseLanguage(cfg.response_language) ? cfg.response_language : 'auto',
    ...(cfg.web_mic===true?{web_mic:true}:{}),
    ...(isVoiceMode(cfg.voice_mode)?{voice_mode:cfg.voice_mode}:{}),
    interactive_buttons: cfg.interactive_buttons !== false,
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
