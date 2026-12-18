import { type KeywordRule } from './quotaRules';
import type { MessageLogEntry } from './api';
import {
  analyzeAffectAndBehavior,
  auditAndPolishResponse,
  buildInteractiveOptions,
  buildSmartContextualFallback,
  composeAffectiveScenarioReply,
  defaultWhatsAppReply,
  type AffectiveAnalysis,
  type BotResponseLanguage,
  type BusinessMode,
  type InteractiveReplyOption,
} from './affectiveEngine';
import { matchKeywordIntelligent } from './intelligentMatcher';
import type { SupportedCurrencyCode } from './geoCurrency';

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
    description: 'Answers pricing, opening hours, and live team requests.',
    welcome_message: 'Hi! Welcome to Support. Ask about pricing, opening hours, or anything you need.',
    system_prompt:
      'You are a warm, helpful customer support assistant. Answer questions clearly in 2-3 friendly sentences and ask for an order number or email when helpful.',
    keyword_rules: [
      {
        id: 'preset-pricing',
        trigger: 'pricing',
        reply: 'Our plans start free (100 replies/mo). Pro is $29/mo and Business is $99/mo with Smart AI included.',
        matchType: 'contains',
      },
      {
        id: 'preset-hours',
        trigger: 'hours',
        reply: 'Our team is online Monday to Friday, 9:00 AM to 6:00 PM. Leave your question here and we will follow up.',
        matchType: 'contains',
      },
      {
        id: 'preset-agent',
        trigger: 'agent',
        reply: 'Connecting you with a team member now. Please share your name and order reference so we can help quickly.',
        matchType: 'contains',
      },
    ],
  },
  {
    id: 'ecommerce-orders',
    name: 'Online Store & Orders',
    description: 'Handles order tracking, delivery timing, and easy returns.',
    welcome_message: 'Thanks for messaging our store! Ask to track an order, check shipping, or start a return.',
    system_prompt:
      'You are a friendly online store assistant. Help shoppers check order delivery status, 30-day easy returns, and product questions.',
    keyword_rules: [
      {
        id: 'preset-track',
        trigger: 'track',
        reply: 'Please reply with your Order ID (such as #ORD-1042) and we will send your live delivery update.',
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
        reply: 'We offer free 30-day returns on unused items. Share your Order ID to receive a prepaid return label.',
        matchType: 'contains',
      },
    ],
  },
  {
    id: 'appointment-booking',
    name: 'Appointments & Visits',
    description: 'Helps customers book time slots and find your address.',
    welcome_message: 'Welcome! Ask to book an appointment or get our address and parking info.',
    system_prompt:
      'You are a courteous scheduling coordinator. Help visitors pick a morning or afternoon slot and confirm their preferred day.',
    keyword_rules: [
      {
        id: 'preset-book',
        trigger: 'book',
        reply: 'To reserve a time slot, let us know your preferred day and morning (9am-12pm) or afternoon (1pm-5pm).',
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
  analysis?: AffectiveAnalysis;
  interactiveOptions?: InteractiveReplyOption[];
}

export interface DryRunScenarioOptions {
  businessMode?: BusinessMode;
  responseLanguage?: BotResponseLanguage;
  interactiveButtonsEnabled?: boolean;
  regionalCurrency?: SupportedCurrencyCode;
  allowDefaultReply?: boolean;
}

export function simulateBotDryRun(
  incomingText: string,
  rules: KeywordRule[],
  aiEnabled: boolean,
  systemPrompt: string,
  welcomeMessage: string,
  options: DryRunScenarioOptions = {}
): DryRunPreview {
  const trimmed = incomingText.trim();
  if (!trimmed) {
    return {
      wouldSend: false,
      route: 'no_match',
      matchedTrigger: null,
      replyText: 'Type a sample customer message above to preview how your bot will respond.',
    };
  }

  const businessMode = options.businessMode || 'support';
  const responseLanguage = options.responseLanguage || 'auto';
  const interactiveButtonsEnabled = options.interactiveButtonsEnabled !== false;
  const intelligent = matchKeywordIntelligent(trimmed, rules);
  const matched = intelligent.rule;

  if (matched) {
    const adapted = composeAffectiveScenarioReply({
      incomingText: trimmed,
      baseReply: matched.reply,
      rules,
      businessMode,
      responseLanguage,
      interactiveButtonsEnabled,
      regionalCurrency: options.regionalCurrency,
      systemPrompt,
    });
    return {
      wouldSend: true,
      route: 'keyword',
      matchedTrigger: matched.trigger,
      replyText: adapted.replyText,
      analysis: adapted.analysis,
      interactiveOptions: adapted.interactiveOptions,
    };
  }

  const baseAffect = analyzeAffectAndBehavior({
    text: trimmed,
    businessMode,
    responseLanguage,
    matchedIntent: intelligent.inferredIntent,
    matchLanguageCode: intelligent.language.code,
    matchLanguageLabel: intelligent.language.label,
  });

  if (aiEnabled) {
    const baseSmart = buildSmartContextualFallback({
      incomingText: trimmed,
      businessMode,
      targetLang: baseAffect.targetLanguage,
      inferredIntent: intelligent.inferredIntent,
      allIntents: intelligent.allIntents,
      entities: intelligent.entities,
      systemPrompt,
      welcomeMessage,
      keywordRules: rules,
    });
    const adapted = composeAffectiveScenarioReply({
      incomingText: trimmed,
      baseReply: baseSmart,
      rules,
      businessMode,
      responseLanguage,
      interactiveButtonsEnabled,
      regionalCurrency: options.regionalCurrency,
      systemPrompt,
    });
    return {
      wouldSend: true,
      route: 'ai_agent',
      matchedTrigger: null,
      replyText: adapted.replyText,
      analysis: adapted.analysis,
      interactiveOptions: adapted.interactiveOptions,
    };
  }

  if (welcomeMessage.trim()) {
    const adapted = composeAffectiveScenarioReply({
      incomingText: trimmed,
      baseReply: welcomeMessage.trim(),
      rules,
      businessMode,
      responseLanguage,
      interactiveButtonsEnabled,
      regionalCurrency: options.regionalCurrency,
      systemPrompt,
    });
    return {
      wouldSend: true,
      route: 'welcome',
      matchedTrigger: null,
      replyText: adapted.replyText,
      analysis: adapted.analysis,
      interactiveOptions: adapted.interactiveOptions,
    };
  }

  if (options.allowDefaultReply) {
    return { wouldSend:true,route:'welcome',matchedTrigger:null,
      replyText:defaultWhatsAppReply(baseAffect.targetLanguage),
      analysis:{...baseAffect,allIntents:intelligent.allIntents,matchAlgorithm:null,
        algorithmProfile:intelligent.algorithmProfile,matchConfidence:0,matchedTrigger:null,
        entities:intelligent.entities},interactiveOptions:[] };
  }

  const interactiveOptions = interactiveButtonsEnabled
    ? buildInteractiveOptions({
        businessMode,
        strategy: baseAffect.strategy,
        targetLang: baseAffect.targetLanguage,
        inferredIntent: intelligent.inferredIntent,
        rules,
      })
    : [];

  const friendlySuggestion = buildSmartContextualFallback({
    incomingText: trimmed,
    businessMode,
    targetLang: baseAffect.targetLanguage,
    inferredIntent: intelligent.inferredIntent,
    allIntents: intelligent.allIntents,
    entities: intelligent.entities,
    systemPrompt,
    keywordRules: rules,
  });
  const qa = auditAndPolishResponse({
    draftReply: friendlySuggestion,
    emotion: baseAffect.emotion,
    strategy: baseAffect.strategy,
    targetLang: baseAffect.targetLanguage,
    entities: intelligent.entities,
    hasInteractiveButtons: interactiveOptions.length > 0,
  });

  return {
    wouldSend: false,
    route: 'no_match',
    matchedTrigger: null,
    replyText: `No saved keyword matched (0 replies used). Upgrade to Pro for Smart AI replies, or add a keyword for this topic.\n\nSuggested reply preview: "${qa.replyText}"`,
    analysis: {
      ...baseAffect,
      allIntents: intelligent.allIntents,
      matchAlgorithm: null,
      algorithmProfile: intelligent.algorithmProfile,
      matchConfidence: 0,
      matchedTrigger: null,
      entities: intelligent.entities,
      qualityAssurance: qa.qualityAssurance,
    },
    interactiveOptions,
  };
}

// Neutralize CSV formula injection (CWE-1236) and properly quote RFC 4180 cells
export function escapeCsvCell(value: string): string {
  const raw = String(value ?? '');
  const safe = /^(?:[\t\r\n]|[\s\uFEFF]*[=+\-@])/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildLogsCsv(logs: MessageLogEntry[]): string {
  const headers = ['ID', 'Channel', 'Customer', 'Direction', 'Status', 'Message Preview', 'Timestamp'];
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
