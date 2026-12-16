import { matchKeywordRule, type KeywordRule } from './quotaRules';
import type { MessageLogEntry } from './api';

export interface BotPresetTemplate {
  id: string;
  name: string;
  description: string;
  system_prompt: string;
  welcome_message: string;
  keyword_rules: KeywordRule[];
}

export const BOT_PRESET_TEMPLATES: BotPresetTemplate[] = [
  {
    id: 'support-faq',
    name: 'Customer Support FAQ',
    description: 'Handles pricing, business hours, and human handoff keywords.',
    welcome_message: 'Hi! Welcome to Support. Reply with "pricing", "hours", or ask your question.',
    system_prompt:
      'You are a polite, concise customer support specialist. Answer questions clearly in 2-3 short sentences and ask for an order or account email when needed.',
    keyword_rules: [
      {
        id: 'preset-pricing',
        trigger: 'pricing',
        reply: 'Our plans start free (100 replies/mo). Pro and Business tiers unlock AI replies and extra devices.',
        matchType: 'contains',
      },
      {
        id: 'preset-hours',
        trigger: 'hours',
        reply: 'Our team is online Monday to Friday, 09:00-18:00. Leave your details and we will follow up.',
        matchType: 'contains',
      },
      {
        id: 'preset-agent',
        trigger: 'agent',
        reply: 'Connecting you with a specialist now. Please share your name and order reference.',
        matchType: 'contains',
      },
    ],
  },
  {
    id: 'ecommerce-orders',
    name: 'E-Commerce Orders',
    description: 'Automates order tracking, returns, and shipping questions.',
    welcome_message: 'Thanks for messaging our store! Ask about "track", "shipping", or "returns".',
    system_prompt:
      'You are an e-commerce store concierge. Help customers check shipping timelines, return policies (30-day window), and product availability.',
    keyword_rules: [
      {
        id: 'preset-track',
        trigger: 'track',
        reply: 'Please reply with your Order ID (e.g. #ORD-1042) and we will send your live carrier tracking link.',
        matchType: 'contains',
      },
      {
        id: 'preset-shipping',
        trigger: 'shipping',
        reply: 'Standard delivery takes 2-4 business days. Express next-day shipping is available at checkout.',
        matchType: 'contains',
      },
      {
        id: 'preset-returns',
        trigger: 'return',
        reply: 'We offer free 30-day returns on unused items. Reply with your Order ID to generate a prepaid label.',
        matchType: 'contains',
      },
    ],
  },
  {
    id: 'appointment-booking',
    name: 'Appointment Booking',
    description: 'Confirms slots, location details, and rescheduling requests.',
    welcome_message: 'Welcome! Reply "book" to schedule an appointment or "location" for directions.',
    system_prompt:
      'You are a scheduling coordinator. Help callers pick morning or afternoon appointment slots and confirm their preferred date.',
    keyword_rules: [
      {
        id: 'preset-book',
        trigger: 'book',
        reply: 'To reserve a slot, reply with your preferred day and morning (9am-12pm) or afternoon (1pm-5pm).',
        matchType: 'contains',
      },
      {
        id: 'preset-location',
        trigger: 'location',
        reply: 'We are located at 450 Market St, Suite 300. Free visitor parking is available behind the building.',
        matchType: 'contains',
      },
    ],
  },
];

export interface DryRunPreview {
  wouldSend: boolean;
  route: 'keyword' | 'ai_agent' | 'welcome' | 'no_match';
  matchedTrigger: string | null;
  replyText: string;
}

export function simulateBotDryRun(
  incomingText: string,
  rules: KeywordRule[],
  aiEnabled: boolean,
  systemPrompt: string,
  welcomeMessage: string
): DryRunPreview {
  const trimmed = incomingText.trim();
  if (!trimmed) {
    return {
      wouldSend: false,
      route: 'no_match',
      matchedTrigger: null,
      replyText: 'Enter a sample customer message above to preview your bot response.',
    };
  }

  const matched = matchKeywordRule(trimmed, rules);
  if (matched) {
    return {
      wouldSend: true,
      route: 'keyword',
      matchedTrigger: matched.trigger,
      replyText: matched.reply,
    };
  }

  if (aiEnabled) {
    return {
      wouldSend: true,
      route: 'ai_agent',
      matchedTrigger: null,
      replyText: systemPrompt.trim()
        ? `[AI Agent using your system prompt] Will respond intelligently to: "${trimmed}"`
        : `[AI Agent default persona] Will respond intelligently to: "${trimmed}"`,
    };
  }

  if (welcomeMessage.trim()) {
    return {
      wouldSend: true,
      route: 'welcome',
      matchedTrigger: null,
      replyText: welcomeMessage.trim(),
    };
  }

  return {
    wouldSend: false,
    route: 'no_match',
    matchedTrigger: null,
    replyText: 'No keyword matched (AI Agent is disabled on Free tier — zero quota consumed).',
  };
}

// Neutralize CSV formula injection (CWE-1236) and properly quote RFC 4180 cells
export function escapeCsvCell(value: string): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildLogsCsv(logs: MessageLogEntry[]): string {
  const headers = ['ID', 'Device', 'Recipient', 'Direction', 'Status', 'Message Preview', 'Timestamp'];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const log of logs) {
    lines.push(
      [
        log.id,
        log.gowa_device_id || log.device_id,
        log.recipient_phone,
        log.direction,
        log.status,
        log.message_preview,
        log.created_at,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}
