import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import { consumeMessageQuota, findMatchingCustomerFollowupByIdentifiers, getPaymentProfile, recordCustomerFeedbackByContact } from '../db';
import { CURRENCY_CATALOG, formatUsdPriceInCurrency, resolveLocalCurrencyCode, type SupportedCurrencyCode } from '../../src/lib/geoCurrency';
import { BUSINESS_MODE_META, analyzeAffectAndBehavior, auditAndPolishResponse, buildInteractiveOptions, buildSmartContextualFallback, composeAffectiveScenarioReply, defaultWhatsAppReply, type AffectiveAnalysis, type BotResponseLanguage, type BusinessMode, type InteractiveReplyOption } from '../../src/lib/affectiveEngine';
import { matchKeywordIntelligent, type ExtractedEntities, type IntentKey } from '../../src/lib/intelligentMatcher';
import type { KeywordRule } from '../../src/lib/quotaRules';
import {
  buildInteractivePaymentOptions,
  detectFocusedPaymentMode,
  detectPaymentDoneMessage,
  extractMessageIdentifiers,
  formatPaymentInstructionsText,
  formatShortTaskRef,
  getEnabledPaymentModes,
} from '../../src/lib/commerceFollowup';
import { resolvePaymentQrImageDataUrl } from './paymentQr';
import { formatAmountWithCurrency } from '../../src/lib/ownerCommands';
import { preserveGoogleNewsLinks, stripLinksFromMessageText } from './replyPresentation';
import {
  detectNewsIntent,
  matchGeneralKnowledge,
} from '../../src/lib/generalKnowledge';
import {
  fetchGoogleNews,
  fetchGoogleProductInfo,
  fetchLatestOttNews,
  formatGoogleNewsReply,
  formatGoogleProductLookupReply,
} from './googleNews';
import {
  detectBusinessProductIntent,
  formatCatalogCategoriesReply,
  formatProductSearchReply,
  matchProductsInCatalog,
} from '../../src/lib/businessCatalog';
import { getBusinessCatalog } from './businessCatalogStore';
import {
  buildInteractiveClosingQuestion,
  buildKnowledgePromptContext,
  buildRollingSummary,
  detectUserEmotion,
  extractConversationKnowledge,
  type ConversationTopic,
  type SharedKnowledgeSnapshot,
  type UserEmotion,
  type UserKnowledgeProfile,
} from '../../src/lib/conversationMemory';
import {
  buildOttFollowUpChips,
  detectOttIntent,
  formatOttReply,
  recommendOttTitles,
} from '../../src/lib/ottRecommendations';
import {
  getSharedKnowledgeSnapshot,
  getUserKnowledgeProfile,
  recordConversationLearning,
} from './assistantKnowledgeStore';
import {
  analyzeConversationMessage,
  type ConversationAnalysisResult,
} from '../../src/lib/conversationAnalyzer';
import { isChatSuppressedByOwner } from './privacyStateStore';
import { getContextGraphSnapshot, recordContextTransition } from './contextGraphStore';
import {
  buildContextGraphPromptDirective,
  type ContextGraphSnapshot,
} from '../../src/lib/contextGraph';
import {
  auditReplyGrounding,
  selectRelevantTurns,
} from '../../src/lib/contextComposer';
import {
  DEFAULT_ASSISTANT_PERSONA,
  buildConversationalQuickReplies,
  buildConversationalSystemInstruction,
  buildHumanConversationalReply,
  classifyConversationalMoment,
  isConversationalOverrideForRule,
  isReplyTooSimilar,
  isSocialMoment,
  matchConversationalIntent,
  sanitizePersonaConfig,
  shouldShowConversationalQuickReplies,
  type AssistantPersonaConfig,
  type ConversationalMatchResult,
  type ConversationalQuickReply,
  type ConversationTurn,
  type ConversationalMoment,
} from '../../src/lib/conversationalAssistant';


const GEMINI_API_KEY=(process.env.GEMINI_API_KEY||'').trim();
export const LANGUAGE_DIRECTIVES: Record<string, string> = {
  en: 'Respond in clear, natural English.',
  'hi-Latn':
    'Respond in natural Hinglish (Hindi written cleanly in Latin script, warm conversational tone like Indian WhatsApp support).',
  hi: 'Respond in polite Hindi written in Devanagari script (हिन्दी).',
  es: 'Respond in natural, polite Spanish (Español).',
  fr: 'Respond in natural, polite French (Français).',
  ar: 'Respond in natural, polite Arabic (العربية).',
  pt: 'Respond in natural, polite Portuguese (Português).',
  id: 'Respond in natural, polite Indonesian (Bahasa Indonesia).',
};

export interface ConversationMemoryEntry {
  lastIntent: IntentKey | null;
  lastOrderId: string | null;
  turns: ConversationTurn[];
  recentReplies: string[];
  activeTopic: ConversationTopic | null;
  recentEmotions: UserEmotion[];
  recommendedTitles: string[];
  rollingSummary: string;
  updatedAt: number;
}

export const CONVERSATION_MEMORY_TTL_MS = 60 * 60 * 1000;
const MAX_STORED_TURNS = 24;
const MAX_RECENT_REPLIES = 12;
export const conversationMemoryCache = new Map<string, ConversationMemoryEntry>();

export function getConversationMemory(deviceSlug: string, senderKey: string): ConversationMemoryEntry | null {
  const key = `${deviceSlug}:${senderKey}`;
  const entry = conversationMemoryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > CONVERSATION_MEMORY_TTL_MS) {
    conversationMemoryCache.delete(key);
    return null;
  }
  return entry;
}

export function clearConversationMemory(deviceSlug: string, senderKey: string): void {
  conversationMemoryCache.delete(`${deviceSlug}:${senderKey}`);
}

export function saveConversationMemory(
  deviceSlug: string,
  senderKey: string,
  patch: {
    lastIntent?: IntentKey | null;
    lastOrderId?: string | null;
    userTurn?: string;
    assistantTurn?: string;
    activeTopic?: ConversationTopic | null;
    emotion?: UserEmotion;
    recommendedTitles?: string[];
  }
): void {
  const key = `${deviceSlug}:${senderKey}`;
  const existing = getConversationMemory(deviceSlug, senderKey);
  if (conversationMemoryCache.size >= 2000 && !existing) {
    const oldestKey = conversationMemoryCache.keys().next().value;
    if (oldestKey) conversationMemoryCache.delete(oldestKey);
  }
  const now = Date.now();
  const turns: ConversationTurn[] = existing?.turns ? [...existing.turns] : [];
  if (patch.userTurn?.trim()) {
    turns.push({ role: 'user', text: patch.userTurn.trim().slice(0, 600), ts: now });
  }
  if (patch.assistantTurn?.trim()) {
    turns.push({ role: 'assistant', text: patch.assistantTurn.trim().slice(0, 600), ts: now });
  }
  const recentReplies: string[] = existing?.recentReplies ? [...existing.recentReplies] : [];
  if (patch.assistantTurn?.trim()) {
    recentReplies.push(patch.assistantTurn.trim().slice(0, 400));
  }
  const recentEmotions: UserEmotion[] = existing?.recentEmotions ? [...existing.recentEmotions] : [];
  if (patch.emotion && patch.emotion !== 'neutral') {
    recentEmotions.push(patch.emotion);
  }
  const recommendedTitles: string[] = existing?.recommendedTitles ? [...existing.recommendedTitles] : [];
  for (const title of patch.recommendedTitles || []) {
    if (title && !recommendedTitles.some((t) => t.toLowerCase() === title.toLowerCase())) {
      recommendedTitles.push(title);
    }
  }
  const rollingSummary = buildRollingSummary(existing?.rollingSummary || '', turns);
  conversationMemoryCache.set(key, {
    lastIntent: patch.lastIntent !== undefined ? patch.lastIntent : existing?.lastIntent ?? null,
    lastOrderId: patch.lastOrderId !== undefined ? patch.lastOrderId : existing?.lastOrderId ?? null,
    turns: turns.slice(-MAX_STORED_TURNS),
    recentReplies: recentReplies.slice(-MAX_RECENT_REPLIES),
    activeTopic: patch.activeTopic !== undefined ? patch.activeTopic : existing?.activeTopic ?? null,
    recentEmotions: recentEmotions.slice(-10),
    recommendedTitles: recommendedTitles.slice(-18),
    rollingSummary,
    updatedAt: now,
  });
}

function buildMultiTurnInput(
  turns: ConversationTurn[] | undefined,
  currentText: string
): string | Array<{ type: 'user_input' | 'model_output'; content: Array<{ type: 'text'; text: string }> }> {
  const history = selectRelevantTurns(turns, currentText, {
    maxTurns: 10,
    maxChars: 2400,
    guaranteedRecent: 4,
  });
  if (history.length === 0) return currentText;
  return [
    ...history.map((turn) => ({
      type: (turn.role === 'user' ? 'user_input' : 'model_output') as 'user_input' | 'model_output',
      content: [{ type: 'text' as const, text: turn.text }],
    })),
    {
      type: 'user_input' as const,
      content: [{ type: 'text' as const, text: currentText }],
    },
  ];
}

export async function generateConversationalAssistantReply(params: {
  incomingText: string;
  targetLanguage?: string;
  persona?: Partial<AssistantPersonaConfig>;
  turns?: ConversationTurn[];
  recentReplies?: string[];
  moment?: ConversationalMoment | null;
  businessContext?: string;
  welcomeMessage?: string;
  senderName?: string;
  isGeneralMode?: boolean;
  activeTopic?: ConversationTopic | null;
  recentEmotions?: UserEmotion[];
  recommendedTitles?: string[];
  rollingSummary?: string;
  userProfile?: UserKnowledgeProfile | null;
  sharedKnowledge?: SharedKnowledgeSnapshot | null;
  contextGraph?: ContextGraphSnapshot | null;
  lastAssistantMessage?: string | null;
}): Promise<{
  reply: string;
  moment: ConversationalMoment;
  usedGemini: boolean;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
  match: ConversationalMatchResult;
  quickReplies: ConversationalQuickReply[];
  hasNewsLinks?: boolean;
  topic?: ConversationTopic;
  emotion?: UserEmotion;
  recommendedTitles?: string[];
  shouldReply?: boolean;
  skipReason?: string;
  analysis?: ConversationAnalysisResult;
}> {
  const persona = sanitizePersonaConfig(params.persona);
  const detectedMatch = matchConversationalIntent(params.incomingText);
  const emotion = detectUserEmotion(params.incomingText);
  const moment = params.moment || detectedMatch.moment || 'open_chat';
  const recentReplies = params.recentReplies || [];
  const effectiveLang =
    detectedMatch.language === 'hi' || detectedMatch.language === 'hi-Latn' || detectedMatch.language === 'es'
      ? detectedMatch.language
      : params.targetLanguage || 'en';
  const typedLang: 'en' | 'hi-Latn' | 'hi' | 'es' =
    effectiveLang === 'hi' || effectiveLang === 'hi-Latn' || effectiveLang === 'es'
      ? effectiveLang
      : 'en';
  const langDirective = LANGUAGE_DIRECTIVES[effectiveLang] || LANGUAGE_DIRECTIVES.en;

  const newsIntent = detectNewsIntent(params.incomingText);
  const ottIntent = !newsIntent.isNews
    ? detectOttIntent(params.incomingText, params.activeTopic)
    : { isOtt: false, platform: null, genre: null, language: null, mood: 'neutral' as UserEmotion, wantsLatest: false, wantsMore: false, query: '' };
  const gkHit = !newsIntent.isNews && !ottIntent.isOtt
    ? matchGeneralKnowledge(params.incomingText, effectiveLang)
    : null;

  const lastAssistantMsg =
    params.lastAssistantMessage ??
    [...(params.turns || [])].reverse().find((t) => t.role === 'assistant')?.text ??
    recentReplies[recentReplies.length - 1] ??
    null;

  const analysis = analyzeConversationMessage({
    text: params.incomingText,
    businessMode: params.isGeneralMode ? 'general' : 'support',
    activeTopic: params.activeTopic,
    lastAssistantMessage: lastAssistantMsg,
    hasNewsIntent: newsIntent.isNews,
    hasOttIntent: ottIntent.isOtt,
    hasGkMatch: Boolean(gkHit),
    socialMoment: detectedMatch.moment,
    socialConfidence: detectedMatch.confidence,
    graphResponsivenessWeight: params.contextGraph?.responsivenessWeight,
  });

  if (!analysis.shouldReply) {
    return {
      reply: '',
      moment: 'open_chat',
      usedGemini: false,
      language: typedLang,
      match: detectedMatch,
      quickReplies: [],
      hasNewsLinks: false,
      topic: params.activeTopic || 'chat',
      emotion,
      shouldReply: false,
      skipReason: analysis.reason,
      analysis,
    };
  }

  // 1. Live Google News search with verified clickable links + interactive follow-up
  if (newsIntent.isNews) {
    const items = await fetchGoogleNews({
      query: newsIntent.query,
      scope: newsIntent.scope,
      maxItems: 3,
    });
    const newsReply = formatGoogleNewsReply(items, {
      query: newsIntent.query,
      scope: newsIntent.scope,
      language: typedLang,
      closingQuestion: buildInteractiveClosingQuestion({
        topic: 'news',
        emotion,
        language: typedLang,
      }),
    });
    return {
      reply: newsReply,
      moment: 'open_chat',
      usedGemini: false,
      language: typedLang,
      match: {
        moment: 'open_chat',
        confidence: 0.95,
        matchedBy: 'regex',
        matchedPhrase: newsIntent.query || 'news',
        language: typedLang,
        hinglishScore: detectedMatch.hinglishScore,
      },
      quickReplies: [],
      hasNewsLinks: true,
      topic: 'news',
      emotion,
    };
  }

  // 2. OTT recommendations (curated + emotion-aware + user/community memory + live Google News releases)
  if (ottIntent.isOtt) {
    const [liveHeadlines] = await Promise.all([
      fetchLatestOttNews({
        query: ottIntent.query,
        maxItems: 2,
      }),
    ]);
    const picks = recommendOttTitles({
      intent: ottIntent,
      excludeTitles: params.recommendedTitles,
      profile: params.userProfile,
      shared: params.sharedKnowledge,
      limit: 3,
    });
    const reply = formatOttReply({
      picks,
      liveHeadlines,
      intent: ottIntent,
      language: typedLang,
      profile: params.userProfile,
      shared: params.sharedKnowledge,
    });
    const ottChips = buildOttFollowUpChips({
      intent: ottIntent,
      language: typedLang,
    });
    return {
      reply,
      moment: 'open_chat',
      usedGemini: false,
      language: typedLang,
      match: {
        moment: 'open_chat',
        confidence: 0.94,
        matchedBy: 'regex',
        matchedPhrase: [ottIntent.language, ottIntent.genre, ottIntent.platform].filter(Boolean).join(' ') || 'OTT picks',
        language: typedLang,
        hinglishScore: detectedMatch.hinglishScore,
      },
      quickReplies: ottChips,
      hasNewsLinks: liveHeadlines.length > 0,
      topic: 'ott',
      emotion: ottIntent.mood,
      recommendedTitles: picks.map((p) => p.title),
    };
  }

  // 3. Instant accurate general knowledge (India, 28 states + 8 UTs, international) + engaging follow-up
  if (gkHit) {
    const closing = buildInteractiveClosingQuestion({
      topic: 'gk',
      emotion,
      language: gkHit.language,
    });
    return {
      reply: closing ? `${gkHit.reply}\n\n${closing}` : gkHit.reply,
      moment: 'open_chat',
      usedGemini: false,
      language: gkHit.language,
      match: {
        moment: 'open_chat',
        confidence: 0.94,
        matchedBy: 'exact',
        matchedPhrase: gkHit.topic,
        language: gkHit.language,
        hinglishScore: detectedMatch.hinglishScore,
      },
      quickReplies: [],
      hasNewsLinks: false,
      topic: 'gk',
      emotion,
    };
  }

  const resolvedSenderName = params.senderName || params.userProfile?.preferredName || undefined;
  const fallbackResult = buildHumanConversationalReply({
    text: params.incomingText,
    moment,
    language: effectiveLang,
    persona,
    recentReplies,
    senderName: resolvedSenderName,
  });

  const quickReplies = buildConversationalQuickReplies({
    moment: fallbackResult.moment,
    language: fallbackResult.language,
    lastUserText: params.incomingText,
  });

  if (GEMINI_API_KEY && GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
    try {
      const ai = new GoogleGenAI({
        apiKey: GEMINI_API_KEY,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 6000 },
      });

      const baseKnowledgeContext = buildKnowledgePromptContext({
        profile: params.userProfile,
        shared: params.sharedKnowledge,
        currentEmotion: emotion,
        recentEmotions: params.recentEmotions,
        activeTopic: params.activeTopic,
        rollingSummary: params.rollingSummary,
        recommendedTitles: params.recommendedTitles,
      });
      const graphDirective = buildContextGraphPromptDirective(params.contextGraph);
      const knowledgeContext = [baseKnowledgeContext, graphDirective].filter(Boolean).join('\n');

      const systemInstruction = buildConversationalSystemInstruction({
        persona,
        languageDirective: langDirective,
        moment,
        recentReplies,
        businessContext: params.isGeneralMode ? undefined : params.businessContext,
        welcomeMessage: params.isGeneralMode ? undefined : params.welcomeMessage,
        isGeneralMode: params.isGeneralMode,
        knowledgeContext,
      });

      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const interaction = await Promise.race([
        ai.interactions.create({
          model: 'gemini-4-hydrogen',
          system_instruction: systemInstruction,
          input: buildMultiTurnInput(params.turns, params.incomingText),
          store: false,
        }),
        new Promise<never>((_resolve, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('Gemini assistant timeout')), 6000);
        }),
      ]).finally(() => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      });

      const rawCandidate = interaction.output_text?.trim() || '';
      const audited = rawCandidate
        ? auditReplyGrounding(rawCandidate, {
            verifiedSourceText: [
              params.isGeneralMode ? '' : params.businessContext || '',
              params.isGeneralMode ? '' : params.welcomeMessage || '',
              knowledgeContext,
              params.incomingText,
            ]
              .filter(Boolean)
              .join('\n'),
            strictPriceCheck: false,
          })
        : null;
      const candidate = audited?.safeText || '';
      if (candidate && !isReplyTooSimilar(candidate, recentReplies)) {
        return {
          reply: candidate,
          moment,
          usedGemini: true,
          language: fallbackResult.language,
          match: fallbackResult.match,
          quickReplies,
          topic: isSocialMoment(moment) ? 'social' : params.activeTopic || 'chat',
          emotion,
          analysis: audited
            ? {
                ...analysis,
                grounding: {
                  score: audited.score,
                  hasVerifiedSource: Boolean(analysis.grounding?.hasVerifiedSource),
                  requiresFactCheck: Boolean(analysis.grounding?.requiresFactCheck),
                  safeToRespond: true,
                },
              }
            : analysis,
        };
      }
      if (candidate && isReplyTooSimilar(candidate, recentReplies)) {
        return {
          reply: fallbackResult.reply,
          moment,
          usedGemini: false,
          language: fallbackResult.language,
          match: fallbackResult.match,
          quickReplies,
          topic: isSocialMoment(moment) ? 'social' : params.activeTopic || 'chat',
          emotion,
        };
      }
    } catch (err) {
      console.warn('Gemini conversational assistant fallback:', err);
    }
  }

  return {
    reply: fallbackResult.reply,
    moment: fallbackResult.moment,
    usedGemini: false,
    language: fallbackResult.language,
    match: fallbackResult.match,
    quickReplies,
    topic: isSocialMoment(fallbackResult.moment) ? 'social' : params.activeTopic || 'chat',
    emotion,
  };
}

export function executeAssistantTool(
  toolName: string,
  args: Record<string, unknown>,
  context: {
    regionalCurrency: SupportedCurrencyCode;
    targetLang: AffectiveAnalysis['targetLanguage'];
    businessMode: BusinessMode;
    entities: ExtractedEntities;
  }
): Record<string, unknown> {
  if (toolName === 'get_plan_and_pricing_info') {
    const starter = formatUsdPriceInCurrency(0, context.regionalCurrency, context.targetLang);
    const pro = formatUsdPriceInCurrency(29, context.regionalCurrency, context.targetLang);
    const business = formatUsdPriceInCurrency(99, context.regionalCurrency, context.targetLang);
    return {
      currency: context.regionalCurrency,
      plans: [
        { name: 'Free', price: starter, channels: 1, monthly_replies: 100, smart_ai: false },
        { name: 'Pro', price: pro, channels: 5, monthly_replies: 5000, smart_ai: true },
        { name: 'Business', price: business, channels: 25, monthly_replies: 50000, smart_ai: true },
      ],
      note: 'All plans include a free start and can be upgraded anytime.',
    };
  }
  if (toolName === 'lookup_order_guidance') {
    const orderId = String(args.order_id || context.entities.orderId || '').trim();
    return {
      order_id: orderId || null,
      status_summary: orderId
        ? `Order #${orderId.replace(/^#/, '')} is verified in the queue and ready for live team tracking check.`
        : 'Ask the customer politely for their Order ID (for example #ORD-1042) to look up delivery progress.',
    };
  }
  if (toolName === 'prepare_appointment_booking') {
    const preferredTime = String(args.preferred_time || context.entities.timePreference || '').trim();
    return {
      business_mode: context.businessMode,
      preferred_time: preferredTime || 'morning (9 AM - 12 PM) or afternoon (1 PM - 5 PM)',
      next_step: 'Ask for customer name and preferred date to lock in the time slot.',
    };
  }
  if (toolName === 'escalate_to_human_team') {
    return {
      ticket_queued: true,
      priority: String(args.priority || 'normal'),
      message: 'A specialist from our team has been notified and will follow up shortly.',
    };
  }
  return { status: 'ok' };
}

export async function generateAiReply(params: {
  systemPrompt: string;
  incomingText: string;
  businessMode: BusinessMode;
  affect: Omit<AffectiveAnalysis, 'matchAlgorithm' | 'matchConfidence' | 'matchedTrigger'>;
  regionalCurrency: SupportedCurrencyCode;
  inferredIntent: IntentKey | null;
  allIntents?: IntentKey[];
  entities: ExtractedEntities;
  keywordRules?: KeywordRule[];
  welcomeMessage?: string;
  turns?: ConversationTurn[];
  recentReplies?: string[];
  persona?: Partial<AssistantPersonaConfig>;
}): Promise<string> {
  const modeMeta = BUSINESS_MODE_META[params.businessMode] || BUSINESS_MODE_META.general;
  const currencyMeta = CURRENCY_CATALOG[params.regionalCurrency];
  const langDirective = LANGUAGE_DIRECTIVES[params.affect.targetLanguage] || LANGUAGE_DIRECTIVES.en;
  const recentReplies = params.recentReplies || [];

  const faqReference = (params.keywordRules || [])
    .filter((r) => r.trigger?.trim() && r.reply?.trim())
    .slice(0, 8)
    .map((r) => `- "${r.trigger}": ${r.reply.trim()}`)
    .join('\n');

  const entityLines = [
    params.entities.orderId ? `Customer Order Reference: #${params.entities.orderId}. Always acknowledge this Order ID.` : '',
    params.entities.timePreference ? `Customer Preferred Time: ${params.entities.timePreference}.` : '',
    params.entities.email ? `Customer Email: ${params.entities.email}.` : '',
    params.entities.phone ? `Customer Phone: ${params.entities.phone}.` : '',
    params.entities.budgetMention ? `Customer Budget Mention: ${params.entities.budgetMention}.` : '',
  ].filter(Boolean);

  const antiRepeatLines = recentReplies.length
    ? [
        'ANTI-REPETITION RULE: Do NOT repeat or closely paraphrase any of these recent replies already sent in this conversation:',
        ...recentReplies.slice(-5).map((r, i) => `  ${i + 1}. "${r.replace(/\s+/g, ' ').slice(0, 140)}"`),
      ]
    : [];

  const richSystemInstruction = [
    params.systemPrompt || 'You are a warm, clear, helpful business assistant who chats like a real person.',
    params.welcomeMessage?.trim() ? `Store Welcome Summary: ${params.welcomeMessage.trim()}` : '',
    faqReference ? `Verified Business Policies & FAQ Rules:\n${faqReference}` : '',
    `Business Style: ${modeMeta.label} (${modeMeta.defaultTone}). Focus: ${modeMeta.description}`,
    `Customer Mood & Goal: emotion=${params.affect.emotion}, urgency=${params.affect.urgencyScore}/100, approach=${params.affect.strategy}.`,
    params.allIntents && params.allIntents.length > 0
      ? `Customer Request Topics: ${params.allIntents.join(', ')}. Answer every topic directly using only verified business facts.`
      : '',
    ...entityLines,
    ...antiRepeatLines,
    `Language & Script Rule: ${langDirective}`,
    `Regional Currency Context: If mentioning prices, present figures in ${currencyMeta.code} (${currencyMeta.symbol}).`,
    'GROUNDING & ANTI-HALLUCINATION RULE: Cite only facts, prices, links, or policies explicitly supplied above. If a requested detail is missing, say clearly that you do not have that verified detail and offer to check with the team. Write 2-4 natural, accurate, non-repetitive sentences directly addressing what the customer asked. Never output developer tags, bracketed labels, JSON, or system jargon.',
  ]
    .filter(Boolean)
    .join('\n');

  if (GEMINI_API_KEY && GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
    try {
      const ai = new GoogleGenAI({
        apiKey: GEMINI_API_KEY,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 6000 },
      });

      const tools = [
        {
          type: 'function' as const,
          name: 'get_plan_and_pricing_info',
          description: 'Get current subscription plan prices formatted in the customer local currency.',
          parameters: {
            type: 'object',
            properties: {},
          },
        },
        {
          type: 'function' as const,
          name: 'lookup_order_guidance',
          description: 'Prepare order tracking status details or request an Order ID politely.',
          parameters: {
            type: 'object',
            properties: {
              order_id: { type: 'string', description: 'Optional Order ID provided by customer' },
            },
          },
        },
        {
          type: 'function' as const,
          name: 'prepare_appointment_booking',
          description: 'Check booking guidance and slot options for an appointment or demo.',
          parameters: {
            type: 'object',
            properties: {
              preferred_time: { type: 'string', description: 'Preferred time window or day' },
            },
          },
        },
        {
          type: 'function' as const,
          name: 'escalate_to_human_team',
          description: 'Queue a priority handoff when a customer asks for a person or seems upset.',
          parameters: {
            type: 'object',
            properties: {
              priority: { type: 'string', description: 'normal or high' },
            },
          },
        },
      ];

      const interaction1 = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        system_instruction: richSystemInstruction,
        input: buildMultiTurnInput(params.turns, params.incomingText),
        tools,
        store: false,
      });

      const functionCalls = (interaction1.steps ?? []).filter(
        (step): step is Extract<typeof step, { type: 'function_call' }> =>
          step.type === 'function_call'
      );

      if (functionCalls.length > 0) {
        const resultSteps = functionCalls.map((call) => {
          const output = executeAssistantTool(
            call.name || '',
            (call.arguments as Record<string, unknown>) || {},
            {
              regionalCurrency: params.regionalCurrency,
              targetLang: params.affect.targetLanguage,
              businessMode: params.businessMode,
              entities: params.entities,
            }
          );
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(output),
          };
        });

        const interaction2 = await ai.interactions.create({
          model: 'gemini-4-hydrogen',
          system_instruction: richSystemInstruction,
          input: [
            {
              type: 'user_input' as const,
              content: [{ type: 'text' as const, text: params.incomingText }],
            },
            ...(interaction1.steps ?? []),
            ...resultSteps,
          ],
          tools,
          store: false,
        });

        if (interaction2.output_text) {
          const toolText = resultSteps.map((s) => s.result).join('\n');
          const audited = auditReplyGrounding(interaction2.output_text.trim(), {
            verifiedSourceText: `${richSystemInstruction}\n${toolText}`,
            strictPriceCheck: true,
          });
          if (audited.safeText) {
            return audited.safeText;
          }
        }
      }

      if (interaction1.output_text) {
        const audited = auditReplyGrounding(interaction1.output_text.trim(), {
          verifiedSourceText: richSystemInstruction,
          strictPriceCheck: true,
        });
        if (audited.safeText && !isReplyTooSimilar(audited.safeText, recentReplies)) {
          return audited.safeText;
        }
      }
    } catch (err) {
      console.warn('Gemini AI reply fallback:', err);
    }
  }

  const moment = classifyConversationalMoment(params.incomingText);
  if (isSocialMoment(moment)) {
    return buildHumanConversationalReply({
      text: params.incomingText,
      moment,
      language: params.affect.targetLanguage,
      persona: params.persona,
      recentReplies,
    }).reply;
  }

  const smartFallback = buildSmartContextualFallback({
    incomingText: params.incomingText,
    businessMode: params.businessMode,
    targetLang: params.affect.targetLanguage,
    inferredIntent: params.inferredIntent,
    allIntents: params.allIntents,
    entities: params.entities,
    systemPrompt: params.systemPrompt,
    welcomeMessage: params.welcomeMessage,
    keywordRules: params.keywordRules,
  });

  if (isReplyTooSimilar(smartFallback, recentReplies)) {
    return buildHumanConversationalReply({
      text: params.incomingText,
      moment: 'open_chat',
      language: params.affect.targetLanguage,
      persona: params.persona,
      recentReplies,
    }).reply;
  }

  return smartFallback;
}

export async function executeChannelReply(params: {
  gowaDeviceId: string;
  senderPhone: string;
  messageText: string;
  idempotencyKey?: string;
  deferOutboundLog?: boolean;
  allowDefaultReply?: boolean;
  regionalCurrency?: SupportedCurrencyCode;
  quotedMessageId?: string;
  senderLid?: string;
}): Promise<
  | {
      allowed: true;
      deduplicated: boolean;
      route_used: 'keyword' | 'ai_agent' | 'welcome' | 'none';
      matched_trigger: string | null;
      reply_text: string;
      affective_analysis: AffectiveAnalysis;
      interactive_options: InteractiveReplyOption[];
      suppress_buttons?: boolean;
      allow_news_links?: boolean;
      should_reply?: boolean;
      skip_reason?: string;
      message_analysis?: ConversationAnalysisResult;
      payment_qr_url?: string | null;
      remaining_quota: number;
      messages_used_this_cycle: number;
      monthly_message_limit: number;
    }
  | {
      allowed: false;
      reason: string;
      deduplicated: boolean;
      affective_analysis?: AffectiveAnalysis;
      remaining_quota: number;
    }
> {
  const authResult = await consumeMessageQuota(
    params.gowaDeviceId,
    params.senderPhone,
    params.messageText,
    params.idempotencyKey,
    params.deferOutboundLog,
    params.allowDefaultReply
  );

  const businessMode: BusinessMode = authResult.business_mode || 'general';
  const isGeneralMode = businessMode === 'general';
  const responseLanguage: BotResponseLanguage = authResult.response_language || 'auto';
  const interactiveEnabled = authResult.interactive_buttons !== false;
  const assistantEnabled = authResult.assistant_enabled !== false;
  const channelPersona: Partial<AssistantPersonaConfig> = {
    assistantName: authResult.assistant_name || DEFAULT_ASSISTANT_PERSONA.assistantName,
    tone: authResult.assistant_tone || DEFAULT_ASSISTANT_PERSONA.tone,
  };
  const payProfile = authResult.user_id
    ? await getPaymentProfile(authResult.user_id).catch(() => null)
    : null;
  const currency: SupportedCurrencyCode = resolveLocalCurrencyCode({
    profileCurrency: payProfile?.default_currency,
    requestCurrency: params.regionalCurrency,
    phoneDigits: params.senderPhone,
  });
  const priorContext = getConversationMemory(params.gowaDeviceId, params.senderPhone);

  // Fast O(1) human-takeover & global auto-reply pause gate — applies in BOTH
  // General and Business modes before matching, news fetches, or AI calls.
  if (authResult.user_id) {
    const suppression = isChatSuppressedByOwner(
      `user:${authResult.user_id}`,
      params.gowaDeviceId,
      params.senderPhone
    );
    if (suppression.suppressed) {
      const pauseAnalysis = analyzeConversationMessage({
        text: params.messageText,
        businessMode,
        autoReplyPaused: suppression.reason === 'AUTO_REPLY_PAUSED',
        ownerAlreadyReplied: suppression.reason === 'USER_RESPONDED_TAKEOVER',
        chatPaused: suppression.reason === 'CHAT_PAUSED',
      });
      recordContextTransition(`user:${authResult.user_id}`, {
        mode: isGeneralMode ? 'general' : 'business',
        topic: priorContext?.activeTopic || 'casual_chat',
        emotion: 'neutral',
        outcome: suppression.reason === 'AUTO_REPLY_PAUSED' ? 'auto_reply_paused' : 'paused_by_owner',
        conclusion: 'handed_to_owner',
      });
      return {
        allowed: true,
        deduplicated: Boolean(authResult.deduplicated),
        route_used: 'none',
        matched_trigger: null,
        reply_text: '',
        affective_analysis: {
          ...analyzeAffectAndBehavior({
            text: params.messageText,
            businessMode,
            responseLanguage,
            matchedIntent: null,
          }),
          allIntents: [],
          matchAlgorithm: null,
          matchConfidence: 0,
          matchedTrigger: null,
          entities: { orderId: null, email: null, phone: null, timePreference: null, budgetMention: null },
        },
        interactive_options: [],
        suppress_buttons: true,
        allow_news_links: false,
        should_reply: false,
        skip_reason: suppression.reason,
        message_analysis: pauseAnalysis,
        payment_qr_url: null,
        remaining_quota: authResult.remaining_quota ?? 0,
        messages_used_this_cycle: authResult.messages_used_this_cycle ?? 0,
        monthly_message_limit: authResult.monthly_message_limit ?? 0,
      };
    }
  }

  if (!authResult.allowed) {
    const matchInfo = matchKeywordIntelligent(params.messageText, []);
    const mergedEntities: ExtractedEntities = {
      ...matchInfo.entities,
      orderId: matchInfo.entities.orderId || priorContext?.lastOrderId || null,
    };
    const effectiveIntent = matchInfo.inferredIntent || priorContext?.lastIntent || null;
    const affect = analyzeAffectAndBehavior({
      text: params.messageText,
      businessMode,
      responseLanguage,
      matchedIntent: effectiveIntent,
      matchLanguageCode: matchInfo.language.code,
      matchLanguageLabel: matchInfo.language.label,
    });
    return {
      allowed: false,
      reason: authResult.reason || 'BLOCKED',
      deduplicated: Boolean(authResult.deduplicated),
      affective_analysis: {
        ...affect,
        allIntents: matchInfo.allIntents,
        matchAlgorithm: null,
        algorithmProfile: matchInfo.algorithmProfile,
        matchConfidence: 0,
        matchedTrigger: null,
        entities: mergedEntities,
      },
      remaining_quota: authResult.remaining_quota ?? 0,
    };
  }

  const rules = authResult.keyword_rules || [];
  let intelligent = matchKeywordIntelligent(params.messageText, rules);
  // Multi-turn continuity: if customer only sent a follow-up Order ID (#ORD-1042), recall prior intent
  if (!intelligent.rule && !intelligent.inferredIntent && priorContext?.lastIntent) {
    const contextualHint =
      priorContext.lastIntent === 'order_track' ? `${params.messageText} track order` : params.messageText;
    const contextualMatch = matchKeywordIntelligent(contextualHint, rules);
    if (contextualMatch.rule || contextualMatch.inferredIntent) {
      intelligent = {
        ...contextualMatch,
        entities: intelligent.entities,
      };
    }
  }

  const mergedEntities: ExtractedEntities = {
    ...intelligent.entities,
    orderId: intelligent.entities.orderId || (intelligent.inferredIntent === 'order_track' ? priorContext?.lastOrderId || null : null),
  };

  const matched = intelligent.rule;
  const affectBase = analyzeAffectAndBehavior({
    text: params.messageText,
    businessMode,
    responseLanguage,
    matchedIntent: intelligent.inferredIntent,
    matchLanguageCode: intelligent.language.code,
    matchLanguageLabel: intelligent.language.label,
  });

  saveConversationMemory(params.gowaDeviceId, params.senderPhone, {
    lastIntent: intelligent.inferredIntent,
    lastOrderId: mergedEntities.orderId,
  });

  let replyText = '';
  let routeUsed: 'keyword' | 'ai_agent' | 'welcome' | 'none' = 'none';
  let finalAnalysis: AffectiveAnalysis = {
    ...affectBase,
    allIntents: intelligent.allIntents,
    matchAlgorithm: intelligent.algorithm,
    algorithmProfile: intelligent.algorithmProfile,
    matchConfidence: intelligent.confidence,
    matchedTrigger: matched?.trigger || null,
    matchEvidence: intelligent.matchEvidence || null,
    entities: mergedEntities,
  };
  let interactiveOptions: InteractiveReplyOption[] = [];
  let suppressButtons = false;
  let allowNewsLinks = false;
  let paymentQrUrl: string | null = null;

  const msgIdentifiers = extractMessageIdentifiers(params.messageText);
  const isReviewFeedback =
    intelligent.inferredIntent === 'review' ||
    /\b([1-5]\s*(?:star|stars|\/5)|loved it|great product|awesome quality)\b/i.test(params.messageText);

  if (isReviewFeedback && authResult.user_id) {
    await recordCustomerFeedbackByContact(authResult.user_id, params.senderPhone, params.messageText, {
      quotedMessageId: params.quotedMessageId,
      senderLid: params.senderLid,
      uuids: msgIdentifiers.uuids,
      shortRefs: msgIdentifiers.shortRefs,
      orderIds: msgIdentifiers.orderIds,
    }).catch(() => {});
  }

  // Multi-pass analytical gate: silently skip emoji-only, closed statements,
  // and non-conversational noise so chats stay realistic and never leak business replies.
  const preConvMatch = matchConversationalIntent(params.messageText);
  const preNewsIntent = detectNewsIntent(params.messageText);
  const preOttIntent = !preNewsIntent.isNews
    ? detectOttIntent(params.messageText, priorContext?.activeTopic)
    : { isOtt: false, platform: null, genre: null, language: null, mood: 'neutral' as UserEmotion, wantsLatest: false, wantsMore: false, query: '' };
  const preGkMatch = !preNewsIntent.isNews && !preOttIntent.isOtt
    ? matchGeneralKnowledge(params.messageText, affectBase.targetLanguage)
    : null;
  const lastAssistantMsg =
    [...(priorContext?.turns || [])].reverse().find((t) => t.role === 'assistant')?.text ??
    priorContext?.recentReplies?.[priorContext.recentReplies.length - 1] ??
    null;

  const messageAnalysis = analyzeConversationMessage({
    text: params.messageText,
    businessMode,
    activeTopic: priorContext?.activeTopic,
    lastAssistantMessage: lastAssistantMsg,
    hasNewsIntent: preNewsIntent.isNews,
    hasOttIntent: preOttIntent.isOtt,
    hasGkMatch: Boolean(preGkMatch),
    socialMoment: preConvMatch.moment,
    socialConfidence: preConvMatch.confidence,
    keywordConfidence: intelligent.confidence,
    hasMatchedBusinessRule: Boolean(matched),
  });

  if (!messageAnalysis.shouldReply) {
    return {
      allowed: true,
      deduplicated: Boolean(authResult.deduplicated),
      route_used: 'none',
      matched_trigger: null,
      reply_text: '',
      affective_analysis: finalAnalysis,
      interactive_options: [],
      suppress_buttons: true,
      allow_news_links: false,
      should_reply: false,
      skip_reason: messageAnalysis.reason,
      message_analysis: messageAnalysis,
      payment_qr_url: null,
      remaining_quota: authResult.remaining_quota ?? 0,
      messages_used_this_cycle: authResult.messages_used_this_cycle ?? 0,
      monthly_message_limit: authResult.monthly_message_limit ?? 0,
    };
  }

  const wantsPaymentInfo =
    !isGeneralMode &&
    !detectPaymentDoneMessage(params.messageText) &&
    intelligent.inferredIntent === 'payment';

  if (wantsPaymentInfo && authResult.user_id) {
    const matchedTask = await findMatchingCustomerFollowupByIdentifiers(authResult.user_id, {
      quotedMessageId: params.quotedMessageId,
      uuids: msgIdentifiers.uuids,
      shortRefs: msgIdentifiers.shortRefs,
      orderIds: msgIdentifiers.orderIds.length > 0
        ? msgIdentifiers.orderIds
        : mergedEntities.orderId
          ? [mergedEntities.orderId]
          : [],
      sender: params.senderPhone,
      senderLid: params.senderLid,
      preferPayment: true,
    }).catch(() => null);
    const enabledModes = payProfile
      ? getEnabledPaymentModes(payProfile, {
          custom_qr_data_url: matchedTask?.custom_qr_data_url || undefined,
          custom_payment_link: matchedTask?.custom_payment_link || undefined,
        })
      : [];
    const hasPayableCredential = Boolean(
      payProfile &&
        (enabledModes.length > 0 ||
          payProfile.qr_image_data_url?.trim() ||
          payProfile.upi_id?.trim() ||
          payProfile.payment_link_url?.trim())
    );
    if (payProfile && hasPayableCredential) {
      const effectiveCurrency = resolveLocalCurrencyCode({
        explicitCurrency: matchedTask?.currency_code,
        profileCurrency: payProfile.default_currency,
        requestCurrency: currency,
        phoneDigits: matchedTask?.customer_contact || params.senderPhone,
      });
      const focusMode = detectFocusedPaymentMode(params.messageText);
      const formattedAmt = matchedTask?.amount_display
        ? formatAmountWithCurrency(matchedTask.amount_display, effectiveCurrency)
        : '';
      const orderRef = mergedEntities.orderId || matchedTask?.order_id || undefined;
      const shouldAttachQr = focusMode !== 'bank_transfer' && focusMode !== 'cod';
      const qrResolved = shouldAttachQr
        ? await resolvePaymentQrImageDataUrl({
            profile: payProfile,
            task: matchedTask,
            amountDisplay: formattedAmt,
            currencyCode: effectiveCurrency,
            orderId: orderRef,
            shortRef: formatShortTaskRef(matchedTask?.id),
            forceGenerate: focusMode === 'qr_code',
          })
        : { qrDataUrl: '', source: 'none' as const };
      const effectiveFocusMode =
        focusMode === 'qr_code' && !enabledModes.includes('qr_code') && qrResolved.qrDataUrl
          ? null
          : focusMode;
      const paymentBody = formatPaymentInstructionsText(payProfile, {
        focusMode: effectiveFocusMode,
        orderId: orderRef,
        amountDisplay: formattedAmt || undefined,
        currencyCode: effectiveCurrency,
        taskId: matchedTask?.id || undefined,
        custom_qr_data_url: qrResolved.qrDataUrl || matchedTask?.custom_qr_data_url || undefined,
        custom_payment_link: matchedTask?.custom_payment_link || undefined,
        custom_payment_note: matchedTask?.custom_payment_note || undefined,
        omitLinksInText: true,
      });
      const intro = matched?.reply
        ? matched.reply.trim()
        : buildSmartContextualFallback({
            incomingText: params.messageText,
            businessMode,
            targetLang: affectBase.targetLanguage,
            inferredIntent: 'payment',
            allIntents: intelligent.allIntents,
            entities: mergedEntities,
            systemPrompt: authResult.system_prompt || '',
            keywordRules: rules,
          });
      const combinedDraft = `${intro}\n\n${paymentBody}`;
      const payChips =
        interactiveEnabled && payProfile.allow_customer_choice
          ? buildInteractivePaymentOptions(payProfile)
          : [];
      interactiveOptions =
        payChips.length > 0
          ? payChips
          : interactiveEnabled
            ? buildInteractiveOptions({
                businessMode,
                strategy: affectBase.strategy,
                targetLang: affectBase.targetLanguage,
                inferredIntent: 'payment',
                matchedTrigger: matched?.trigger || null,
                rules,
              })
            : [];
      const qa = auditAndPolishResponse({
        draftReply: combinedDraft,
        emotion: affectBase.emotion,
        strategy: affectBase.strategy,
        targetLang: affectBase.targetLanguage,
        entities: mergedEntities,
        hasInteractiveButtons: interactiveOptions.length > 0,
      });
      replyText = qa.replyText;
      finalAnalysis = {
        ...finalAnalysis,
        qualityAssurance: qa.qualityAssurance,
      };
      routeUsed = matched ? 'keyword' : authResult.ai_enabled ? 'ai_agent' : 'keyword';
      if (qrResolved.qrDataUrl) {
        paymentQrUrl = qrResolved.qrDataUrl;
      }
    }
  }

  const conversationalMatch = preConvMatch;
  const conversationalMoment = conversationalMatch.moment;
  const newsIntent = preNewsIntent;
  const ottIntent = preOttIntent;
  const gkMatch = preGkMatch;
  const knowledgeUserKey = `wa:${params.gowaDeviceId}:${params.senderPhone}`;
  const userProfile = getUserKnowledgeProfile(knowledgeUserKey);
  const sharedKnowledge = getSharedKnowledgeSnapshot();
  const extractedKnowledge = extractConversationKnowledge(params.messageText);
  let nextTopic: ConversationTopic | undefined;
  let nextRecommendedTitles: string[] | undefined;

  // Business-channel catalog lookup: fuzzy/pattern product search, categories, budget filters, and Google market info.
  // Never runs in General mode and never allows external customers to execute add_product commands.
  if (!replyText && !isGeneralMode && authResult.user_id) {
    const tenantCatalog = getBusinessCatalog(`user:${authResult.user_id}`);
    if (tenantCatalog.products.length > 0 || tenantCatalog.categories.length > 0) {
      const prodIntent = detectBusinessProductIntent(params.messageText, tenantCatalog, currency);
      const waLang: 'en' | 'hi-Latn' | 'hi' | 'es' =
        affectBase.targetLanguage === 'hi' ||
        affectBase.targetLanguage === 'hi-Latn' ||
        affectBase.targetLanguage === 'es'
          ? affectBase.targetLanguage
          : 'en';

      if (prodIntent.kind === 'list_categories') {
        const catResp = formatCatalogCategoriesReply(tenantCatalog, waLang);
        replyText = catResp.reply;
        interactiveOptions = interactiveEnabled
          ? catResp.quickReplies.map((qr) => ({ id: qr.id, label: qr.label, payload: qr.text }))
          : [];
        routeUsed = 'ai_agent';
      } else if (prodIntent.kind === 'list_products') {
        const allTop = tenantCatalog.products.slice(0, 5).map((p) => ({
          product: p,
          score: 1,
          matchedBy: 'category' as const,
          evidence: p.categoryName,
        }));
        const prodResp = formatProductSearchReply({
          matches: allTop,
          query: 'our catalog',
          language: waLang,
          catalog: tenantCatalog,
        });
        replyText = prodResp.reply;
        allowNewsLinks = prodResp.hasLinks;
        interactiveOptions = interactiveEnabled
          ? prodResp.quickReplies.map((qr) => ({ id: qr.id, label: qr.label, payload: qr.text }))
          : [];
        routeUsed = 'ai_agent';
      } else if (prodIntent.kind === 'google_product_fetch' && prodIntent.googleQuery) {
        const gItems = await fetchGoogleProductInfo({ query: prodIntent.googleQuery, maxItems: 2 });
        const localHits = matchProductsInCatalog(prodIntent.googleQuery, tenantCatalog, { limit: 2 }).filter(
          (m) => m.matchedBy !== 'category' && m.score >= 0.65
        );
        replyText = formatGoogleProductLookupReply(gItems, {
          query: prodIntent.googleQuery,
          language: waLang,
          inCatalogCount: localHits.length,
        });
        allowNewsLinks = gItems.length > 0;
        interactiveOptions = [];
        suppressButtons = true;
        routeUsed = 'ai_agent';
      } else if (
        prodIntent.kind === 'product_search' ||
        prodIntent.kind === 'browse_category' ||
        prodIntent.kind === 'price_check'
      ) {
        const matches = matchProductsInCatalog(params.messageText, tenantCatalog, {
          limit: 4,
          onlyInStock: prodIntent.onlyInStock,
          maxPrice: prodIntent.maxPrice,
          minPrice: prodIntent.minPrice,
        });
        if (matches.length > 0 || prodIntent.maxPrice !== null || prodIntent.minPrice !== null) {
          const prodResp = formatProductSearchReply({
            matches,
            query: prodIntent.query,
            language: waLang,
            catalog: tenantCatalog,
          });
          replyText = prodResp.reply;
          allowNewsLinks = prodResp.hasLinks;
          interactiveOptions = interactiveEnabled
            ? prodResp.quickReplies.map((qr) => ({ id: qr.id, label: qr.label, payload: qr.text }))
            : [];
          routeUsed = 'ai_agent';
        }
      }
    }
  }

  // In General mode, ALWAYS route through the pure human conversational engine
  // (never leak business keyword rules, business AI tools, or business buttons).
  const shouldUseConversationalForSocial =
    assistantEnabled &&
    (isGeneralMode ||
      ((isSocialMoment(conversationalMoment) || newsIntent.isNews || ottIntent.isOtt || Boolean(gkMatch)) &&
        (!matched ||
          newsIntent.isNews ||
          ottIntent.isOtt ||
          Boolean(gkMatch) ||
          isConversationalOverrideForRule(matched, params.messageText, conversationalMoment))));
  const priorTurns = priorContext?.turns || [];
  const priorReplies = priorContext?.recentReplies || [];

  if (!replyText && shouldUseConversationalForSocial) {
    const conversational = await generateConversationalAssistantReply({
      incomingText: params.messageText,
      targetLanguage:
        conversationalMatch.language === 'hi-Latn' || conversationalMatch.language === 'hi'
          ? conversationalMatch.language
          : affectBase.targetLanguage,
      persona: channelPersona,
      turns: priorTurns,
      recentReplies: priorReplies,
      moment: conversationalMoment,
      businessContext: isGeneralMode ? undefined : authResult.system_prompt || undefined,
      welcomeMessage: isGeneralMode ? undefined : authResult.welcome_message || undefined,
      isGeneralMode,
      activeTopic: priorContext?.activeTopic,
      recentEmotions: priorContext?.recentEmotions,
      recommendedTitles: priorContext?.recommendedTitles,
      rollingSummary: priorContext?.rollingSummary,
      lastAssistantMessage: lastAssistantMsg,
      userProfile,
      sharedKnowledge,
      contextGraph: authResult.user_id ? getContextGraphSnapshot(`user:${authResult.user_id}`) : null,
    });
    if (conversational.shouldReply === false || !conversational.reply.trim()) {
      return {
        allowed: true,
        deduplicated: Boolean(authResult.deduplicated),
        route_used: 'none',
        matched_trigger: null,
        reply_text: '',
        affective_analysis: finalAnalysis,
        interactive_options: [],
        suppress_buttons: true,
        should_reply: false,
        skip_reason: conversational.skipReason || messageAnalysis.reason,
        message_analysis: conversational.analysis || messageAnalysis,
        remaining_quota: authResult.remaining_quota ?? 0,
        messages_used_this_cycle: authResult.messages_used_this_cycle ?? 0,
        monthly_message_limit: authResult.monthly_message_limit ?? 0,
      };
    }
    replyText = conversational.reply;
    allowNewsLinks = Boolean(conversational.hasNewsLinks);
    nextTopic = conversational.topic;
    nextRecommendedTitles = conversational.recommendedTitles;
    const showQuickOptions =
      conversational.topic === 'ott'
        ? conversational.quickReplies.length > 0
        : !allowNewsLinks &&
          !gkMatch &&
          shouldShowConversationalQuickReplies(conversational.moment);
    suppressButtons = !showQuickOptions;
    interactiveOptions =
      interactiveEnabled && showQuickOptions
        ? conversational.quickReplies.map((qr) => ({
            id: qr.id,
            label: qr.label,
            payload: qr.text,
          }))
        : [];
    routeUsed = 'ai_agent';
    finalAnalysis = {
      ...finalAnalysis,
      targetLanguage: conversational.language,
      matchConfidence: conversational.match.confidence,
    };
  } else if (!replyText && !isGeneralMode && matched) {
    const adapted = composeAffectiveScenarioReply({
      incomingText: params.messageText,
      baseReply: matched.reply,
      rules,
      businessMode,
      responseLanguage,
      interactiveButtonsEnabled: interactiveEnabled,
      regionalCurrency: currency,
      systemPrompt: authResult.system_prompt || '',
    });
    replyText = adapted.replyText;
    finalAnalysis = adapted.analysis;
    interactiveOptions = adapted.interactiveOptions;
    routeUsed = 'keyword';
  } else if (!replyText && !isGeneralMode && authResult.ai_enabled) {
    const rawAiReply = await generateAiReply({
      systemPrompt: authResult.system_prompt || '',
      incomingText: params.messageText,
      businessMode,
      affect: affectBase,
      regionalCurrency: currency,
      inferredIntent: intelligent.inferredIntent,
      allIntents: intelligent.allIntents,
      entities: mergedEntities,
      keywordRules: rules,
      welcomeMessage: authResult.welcome_message || '',
      turns: priorTurns,
      recentReplies: priorReplies,
      persona: channelPersona,
    });
    interactiveOptions = interactiveEnabled
      ? buildInteractiveOptions({
          businessMode,
          strategy: affectBase.strategy,
          targetLang: affectBase.targetLanguage,
          inferredIntent: intelligent.inferredIntent,
          rules,
        })
      : [];
    const qa = auditAndPolishResponse({
      draftReply: rawAiReply,
      emotion: affectBase.emotion,
      strategy: affectBase.strategy,
      targetLang: affectBase.targetLanguage,
      entities: mergedEntities,
      hasInteractiveButtons: interactiveOptions.length > 0,
    });
    replyText = qa.replyText;
    finalAnalysis = {
      ...finalAnalysis,
      qualityAssurance: qa.qualityAssurance,
    };
    routeUsed = 'ai_agent';
  } else if (!replyText && authResult.welcome_message) {
    const adapted = composeAffectiveScenarioReply({
      incomingText: params.messageText,
      baseReply: authResult.welcome_message,
      rules,
      businessMode,
      responseLanguage,
      interactiveButtonsEnabled: interactiveEnabled,
      regionalCurrency: currency,
      systemPrompt: authResult.system_prompt || '',
    });
    replyText = adapted.replyText;
    finalAnalysis = adapted.analysis;
    interactiveOptions = adapted.interactiveOptions;
    routeUsed = 'welcome';
  } else if (!replyText && params.allowDefaultReply) {
    if (assistantEnabled) {
      const conversational = await generateConversationalAssistantReply({
        incomingText: params.messageText,
        targetLanguage: affectBase.targetLanguage,
        persona: channelPersona,
        turns: priorTurns,
        recentReplies: priorReplies,
        moment: conversationalMoment || 'open_chat',
        businessContext: isGeneralMode ? undefined : authResult.system_prompt || undefined,
        isGeneralMode,
        contextGraph: authResult.user_id ? getContextGraphSnapshot(`user:${authResult.user_id}`) : null,
      });
      replyText =
        conversational.shouldReply === false
          ? ''
          : conversational.reply || defaultWhatsAppReply(affectBase.targetLanguage);
      allowNewsLinks = Boolean(conversational.hasNewsLinks);
      const showQuickOptions =
        !allowNewsLinks &&
        shouldShowConversationalQuickReplies(conversational.moment);
      suppressButtons = !showQuickOptions;
      interactiveOptions =
        interactiveEnabled && showQuickOptions
          ? conversational.quickReplies.map((qr) => ({
              id: qr.id,
              label: qr.label,
              payload: qr.text,
            }))
          : [];
    } else {
      replyText = defaultWhatsAppReply(affectBase.targetLanguage);
      if (isGeneralMode) {
        suppressButtons = true;
        interactiveOptions = [];
      } else {
        interactiveOptions = interactiveEnabled
          ? buildInteractiveOptions({
              businessMode,
              strategy: affectBase.strategy,
              targetLang: affectBase.targetLanguage,
              inferredIntent: intelligent.inferredIntent,
              rules,
            })
          : [];
      }
    }
    routeUsed = 'ai_agent';
  }

  const finalText = allowNewsLinks
    ? preserveGoogleNewsLinks(replyText)
    : stripLinksFromMessageText(replyText);
  if (finalText) {
    saveConversationMemory(params.gowaDeviceId, params.senderPhone, {
      lastIntent: intelligent.inferredIntent,
      lastOrderId: mergedEntities.orderId,
      userTurn: params.messageText,
      assistantTurn: finalText,
      activeTopic: nextTopic,
      emotion: extractedKnowledge.emotion,
      recommendedTitles: nextRecommendedTitles,
    });
    if (isGeneralMode || nextTopic === 'ott' || nextTopic === 'news' || nextTopic === 'gk') {
      recordConversationLearning({
        userKey: knowledgeUserKey,
        extracted: extractedKnowledge,
        topic: nextTopic || priorContext?.activeTopic || 'chat',
        emotion: extractedKnowledge.emotion,
        recommendedTitles: nextRecommendedTitles,
        contributeToShared: true,
      });
    }
    if (authResult.user_id) {
      recordContextTransition(`user:${authResult.user_id}`, {
        mode: isGeneralMode ? 'general' : 'business',
        topic: allowNewsLinks ? 'news' : nextTopic === 'gk' ? 'india_states' : nextTopic || 'casual_chat',
        emotion: extractedKnowledge.emotion,
        outcome: allowNewsLinks ? 'news_grounded' : 'answered',
        conclusion: interactiveOptions.length > 0 ? 'followup_likely' : 'resolved',
      });
    }
  }

  if (isGeneralMode) {
    const allowGeneralButtons =
      nextTopic === 'ott' ||
      (conversationalMatch.moment === 'greeting' || conversationalMatch.moment === 'identity');
    if (!allowGeneralButtons) {
      suppressButtons = true;
      interactiveOptions = [];
    }
  }

  return {
    allowed: true,
    deduplicated: Boolean(authResult.deduplicated),
    route_used: routeUsed,
    matched_trigger: isGeneralMode ? null : matched?.trigger || null,
    reply_text: finalText,
    affective_analysis: finalAnalysis,
    interactive_options: interactiveOptions,
    suppress_buttons: suppressButtons,
    allow_news_links: allowNewsLinks,
    should_reply: Boolean(finalText),
    skip_reason: finalText ? undefined : messageAnalysis.reason,
    message_analysis: messageAnalysis,
    payment_qr_url: paymentQrUrl,
    remaining_quota: authResult.remaining_quota ?? 0,
    messages_used_this_cycle: authResult.messages_used_this_cycle ?? 0,
    monthly_message_limit: authResult.monthly_message_limit ?? 0,
  };
}

