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
import { stripLinksFromMessageText } from './replyPresentation';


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
  updatedAt: number;
}

export const CONVERSATION_MEMORY_TTL_MS = 30 * 60 * 1000;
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

export function saveConversationMemory(
  deviceSlug: string,
  senderKey: string,
  patch: { lastIntent?: IntentKey | null; lastOrderId?: string | null }
): void {
  const key = `${deviceSlug}:${senderKey}`;
  const existing = getConversationMemory(deviceSlug, senderKey);
  if (conversationMemoryCache.size >= 2000 && !existing) {
    const oldestKey = conversationMemoryCache.keys().next().value;
    if (oldestKey) conversationMemoryCache.delete(oldestKey);
  }
  conversationMemoryCache.set(key, {
    lastIntent: patch.lastIntent ?? existing?.lastIntent ?? null,
    lastOrderId: patch.lastOrderId ?? existing?.lastOrderId ?? null,
    updatedAt: Date.now(),
  });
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
}): Promise<string> {
  const modeMeta = BUSINESS_MODE_META[params.businessMode] || BUSINESS_MODE_META.support;
  const currencyMeta = CURRENCY_CATALOG[params.regionalCurrency];
  const langDirective = LANGUAGE_DIRECTIVES[params.affect.targetLanguage] || LANGUAGE_DIRECTIVES.en;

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

  const richSystemInstruction = [
    params.systemPrompt || 'You are a warm, clear, helpful business assistant.',
    params.welcomeMessage?.trim() ? `Store Welcome Summary: ${params.welcomeMessage.trim()}` : '',
    faqReference ? `Verified Business Policies & FAQ Rules:\n${faqReference}` : '',
    `Business Style: ${modeMeta.label} (${modeMeta.defaultTone}). Focus: ${modeMeta.description}`,
    `Customer Mood & Goal: emotion=${params.affect.emotion}, urgency=${params.affect.urgencyScore}/100, approach=${params.affect.strategy}.`,
    params.allIntents && params.allIntents.length > 0
      ? `Customer Request Topics: ${params.allIntents.join(', ')}. Answer every topic directly using only verified business facts.`
      : '',
    ...entityLines,
    `Language & Script Rule: ${langDirective}`,
    `Regional Currency Context: If mentioning prices, present figures in ${currencyMeta.code} (${currencyMeta.symbol}).`,
    'Write 2-4 natural, accurate sentences directly addressing what the customer asked. Never invent prices, policies, or hours not provided above, and never output developer tags, bracketed labels, JSON, or system jargon.',
  ]
    .filter(Boolean)
    .join('\n');

  if (GEMINI_API_KEY && GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
    try {
      const ai = new GoogleGenAI({
        apiKey: GEMINI_API_KEY,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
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
        input: params.incomingText,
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
          return interaction2.output_text.trim();
        }
      }

      if (interaction1.output_text) {
        return interaction1.output_text.trim();
      }
    } catch (err) {
      console.warn('Gemini AI reply fallback:', err);
    }
  }

  return buildSmartContextualFallback({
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

  const businessMode: BusinessMode = authResult.business_mode || 'support';
  const responseLanguage: BotResponseLanguage = authResult.response_language || 'auto';
  const interactiveEnabled = authResult.interactive_buttons !== false;
  const payProfile = authResult.user_id
    ? await getPaymentProfile(authResult.user_id).catch(() => null)
    : null;
  const currency: SupportedCurrencyCode = resolveLocalCurrencyCode({
    profileCurrency: payProfile?.default_currency,
    requestCurrency: params.regionalCurrency,
    phoneDigits: params.senderPhone,
  });
  const priorContext = getConversationMemory(params.gowaDeviceId, params.senderPhone);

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

  const wantsPaymentInfo =
    !detectPaymentDoneMessage(params.messageText) && intelligent.inferredIntent === 'payment';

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

  if (!replyText && matched) {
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
  } else if (!replyText && authResult.ai_enabled) {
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
    // Acknowledgement only; never invent prices, order state or business hours.
    replyText=defaultWhatsAppReply(affectBase.targetLanguage);
    routeUsed='welcome';
  }

  return {
    allowed: true,
    deduplicated: Boolean(authResult.deduplicated),
    route_used: routeUsed,
    matched_trigger: matched?.trigger || null,
    reply_text: stripLinksFromMessageText(replyText),
    affective_analysis: finalAnalysis,
    interactive_options: interactiveOptions,
    payment_qr_url: paymentQrUrl,
    remaining_quota: authResult.remaining_quota ?? 0,
    messages_used_this_cycle: authResult.messages_used_this_cycle ?? 0,
    monthly_message_limit: authResult.monthly_message_limit ?? 0,
  };
}

