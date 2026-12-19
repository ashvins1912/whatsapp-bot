import express from 'express';
import { findUserDevice } from '../db';
import { authMiddleware, type AuthedRequest } from '../runtime';
import { isValidUuid } from '../../src/lib/securityRules';
import {
  matchConversationalIntent,
  sanitizePersonaConfig,
} from '../../src/lib/conversationalAssistant';
import {
  clearConversationMemory,
  generateConversationalAssistantReply,
  getConversationMemory,
  saveConversationMemory,
} from '../services/replies';
import {
  clearUserKnowledgeProfile,
  getSharedKnowledgeSnapshot,
  getUserKnowledgeProfile,
  recordConversationLearning,
} from '../services/assistantKnowledgeStore';
import { extractConversationKnowledge } from '../../src/lib/conversationMemory';

import {
  formatCatalogCategoriesReply,
  formatCatalogPrice,
  formatProductSearchReply,
  detectBusinessProductIntent,
  matchProductsInCatalog,
} from '../../src/lib/businessCatalog';
import {
  getBusinessCatalog,
  upsertCatalogProduct,
} from '../services/businessCatalogStore';
import {
  fetchGoogleProductInfo,
  formatGoogleProductLookupReply,
} from '../services/googleNews';
import {
  parseSelfChatControlCommand,
  redactSecretFromText,
} from '../../src/lib/privacyCrypto';
import {
  clearOwnerTakeover,
  clearTenantEncryptionKey,
  formatPrivacyStatusSummary,
  getTenantPrivacyStatus,
  isChatSuppressedByOwner,
  recordOwnerTakeover,
  setTenantEncryptionKey,
  unassignBotFromChat,
  updateTenantPrivacySettings,
} from '../services/privacyStateStore';
import {
  assignAndOptionallyReply,
  assignAndReplyAllPending,
  formatPendingChatsSummary,
} from '../services/botHandoff';
import {
  getContextGraphSnapshot,
  recordContextTransition,
} from '../services/contextGraphStore';
import type { SupportedCurrencyCode } from '../../src/lib/geoCurrency';

function sanitizeSessionId(raw: unknown): string {
  const s = String(raw || 'default')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  return s || 'default';
}

export function registerAssistantRoutes(app: express.Express) {
  app.post('/api/assistant/chat', authMiddleware, async (req: AuthedRequest, res) => {
    const message = String(req.body?.message || '').trim().slice(0, 1000);
    if (!message) {
      return res.status(400).json({ error: 'Message text is required.' });
    }

    const sessionId = sanitizeSessionId(req.body?.session_id);
    const persona = sanitizePersonaConfig(req.body?.persona);
    const channelId = typeof req.body?.channel_id === 'string' ? req.body.channel_id.trim() : '';
    const requestedMode = req.body?.mode === 'business' ? 'business' : req.body?.mode === 'general' ? 'general' : null;
    const defaultCurrency = (String(req.body?.currency || 'INR').toUpperCase() || 'INR') as SupportedCurrencyCode;

    let businessContext: string | undefined;
    let welcomeMessage: string | undefined;
    let isGeneralMode = requestedMode ? requestedMode === 'general' : true;
    let memoryScope = `assistant:${req.user!.id}:${isGeneralMode ? 'general' : 'business'}`;
    const knowledgeUserKey = `user:${req.user!.id}`;

    if (channelId && isValidUuid(channelId)) {
      const device = await findUserDevice(channelId, req.user!.id).catch(() => null);
      if (device) {
        const channelIsGeneral = (device.channel_summary?.business_mode || 'general') === 'general';
        isGeneralMode = requestedMode ? requestedMode === 'general' : channelIsGeneral;
        businessContext = isGeneralMode ? undefined : device.system_prompt?.trim() || undefined;
        welcomeMessage = isGeneralMode ? undefined : device.welcome_message?.trim() || undefined;
        memoryScope = `assistant:${req.user!.id}:${device.id}:${isGeneralMode ? 'general' : 'business'}`;
      }
    }

    const senderKey = sessionId;
    const prior = getConversationMemory(memoryScope, senderKey);
    const matchInfo = matchConversationalIntent(message);
    const moment = matchInfo.moment || 'open_chat';
    const language = matchInfo.language;
    const extracted = extractConversationKnowledge(message);
    const userProfile = getUserKnowledgeProfile(knowledgeUserKey);
    const sharedKnowledge = getSharedKnowledgeSnapshot();

    try {
      const senderName =
        typeof req.body?.sender_name === 'string'
          ? req.body.sender_name.trim().slice(0, 40)
          : undefined;
      const lastAssistantMessage =
        [...(prior?.turns || [])].reverse().find((t) => t.role === 'assistant')?.text ??
        prior?.recentReplies?.[prior.recentReplies.length - 1] ??
        null;

      const privacyTenantKey = `user:${req.user!.id}`;
      const typedLangTop: 'en' | 'hi-Latn' | 'hi' | 'es' =
        language === 'hi' || language === 'hi-Latn' || language === 'es' ? language : 'en';
      const isHiTop = typedLangTop === 'hi-Latn' || typedLangTop === 'hi';

      // Self-chat privacy / auto-reply / AES-256-GCM encryption commands (works in BOTH General and Business modes)
      const controlCmd = parseSelfChatControlCommand(message);
      if (controlCmd) {
        let controlReply = '';
        let updatedStatus = getTenantPrivacyStatus(privacyTenantKey);
        if (controlCmd.kind === 'auto_reply_off') {
          updatedStatus = updateTenantPrivacySettings(privacyTenantKey, { autoReplyEnabled: false });
          controlReply = isHiTop
            ? 'Auto-reply ab OFF (Paused) kar diya gaya hai. Jab chahein "auto reply on" ya "bot chalu karo" bhej kar dobara chalu kar sakte hain.'
            : 'Auto-reply is now OFF (Paused). Send "auto reply on" anytime to activate replies again.';
        } else if (controlCmd.kind === 'auto_reply_on') {
          updatedStatus = updateTenantPrivacySettings(privacyTenantKey, { autoReplyEnabled: true });
          clearOwnerTakeover(privacyTenantKey, 'assistant', sessionId);
          controlReply = isHiTop
            ? 'Auto-reply ab ON (Active) hai! Main dobara madad karne ke liye ready hoon.'
            : 'Auto-reply is now ON (Active). Ready to respond when needed!';
        } else if (controlCmd.kind === 'pause_chat') {
          const target = controlCmd.targetPhone || sessionId;
          recordOwnerTakeover(privacyTenantKey, 'assistant', target, {
            reason: 'owner_replied',
            cooldownMinutes: controlCmd.cooldownMinutes,
          });
          updatedStatus = getTenantPrivacyStatus(privacyTenantKey);
          controlReply = isHiTop
            ? `Is chat ke liye bot pause kar diya gaya hai (${updatedStatus.ownerTakeoverCooldownMinutes} min tak) kyunki aapne reply kar diya hai. Dobara chalu karne ke liye "resume chat" bhejein.`
            : `Bot paused for this chat (${updatedStatus.ownerTakeoverCooldownMinutes} min) so it never talks over you. Send "resume chat" anytime to resume.`;
        } else if (controlCmd.kind === 'resume_chat') {
          const target = controlCmd.targetPhone || sessionId;
          clearOwnerTakeover(privacyTenantKey, 'assistant', target);
          updatedStatus = getTenantPrivacyStatus(privacyTenantKey);
          controlReply = isHiTop
            ? 'Is chat ke liye bot dobara resume ho gaya hai!'
            : 'Bot resumed for this chat.';
        } else if (controlCmd.kind === 'assign_bot' && controlCmd.targetPhone) {
          const targetScope = channelId && isValidUuid(channelId) ? (await findUserDevice(channelId, req.user!.id).catch(() => null))?.gowa_device_id || 'assistant' : 'assistant';
          const assignMode = controlCmd.assignMode || 'new_only';
          const handoffRes = await assignAndOptionallyReply({
            tenantKey: privacyTenantKey,
            scopeKey: targetScope,
            contactKey: controlCmd.targetPhone,
            mode: assignMode,
            durationMinutes: controlCmd.cooldownMinutes,
            assignedBy: 'owner_command',
          });
          updatedStatus = getTenantPrivacyStatus(privacyTenantKey);
          controlReply =
            assignMode === 'reply_and_new'
              ? handoffRes.replied
                ? `Bot assigned to +${controlCmd.targetPhone} and replied to their waiting message.`
                : `Bot assigned to +${controlCmd.targetPhone} (will handle new messages; no waiting WhatsApp message to reply to yet).`
              : `Bot assigned to +${controlCmd.targetPhone} for upcoming new messages.`;
        } else if (controlCmd.kind === 'unassign_bot' && controlCmd.targetPhone) {
          const targetScope = channelId && isValidUuid(channelId) ? (await findUserDevice(channelId, req.user!.id).catch(() => null))?.gowa_device_id || 'assistant' : 'assistant';
          const removed = unassignBotFromChat(privacyTenantKey, targetScope, controlCmd.targetPhone);
          updatedStatus = getTenantPrivacyStatus(privacyTenantKey);
          controlReply = removed
            ? `Bot unassigned from +${controlCmd.targetPhone}. You have control again.`
            : `No active bot assignment found for +${controlCmd.targetPhone}.`;
        } else if (controlCmd.kind === 'assign_all_pending') {
          const batch = await assignAndReplyAllPending({ tenantKey: privacyTenantKey, maxBatch: 10 });
          updatedStatus = getTenantPrivacyStatus(privacyTenantKey);
          controlReply =
            batch.totalWaiting === 0
              ? 'No unanswered chats are waiting right now.'
              : `Assigned bot to ${batch.processed}/${batch.totalWaiting} waiting chat(s); sent ${batch.repliedCount} immediate reply(s).`;
        } else if (controlCmd.kind === 'pending_chats') {
          controlReply = formatPendingChatsSummary(updatedStatus);
        } else if (controlCmd.kind === 'auto_assign_setting') {
          updatedStatus = updateTenantPrivacySettings(privacyTenantKey, {
            autoAssignUnansweredEnabled: controlCmd.autoAssignEnabled ?? true,
            ...(controlCmd.autoAssignMinutes !== undefined
              ? { autoAssignAfterMinutes: controlCmd.autoAssignMinutes }
              : {}),
          });
          controlReply = updatedStatus.autoAssignUnansweredEnabled
            ? `Auto-assign unanswered chats is ON (after ${updatedStatus.autoAssignAfterMinutes} min without your reply).`
            : 'Auto-assign unanswered chats is OFF.';
        } else if (controlCmd.kind === 'set_key') {
          try {
            updatedStatus = setTenantEncryptionKey(privacyTenantKey, controlCmd.secretKey || '');
            controlReply = isHiTop
              ? `End-to-end encryption key active ho gayi hai (${updatedStatus.encryption.algorithm}, ID ${updatedStatus.encryption.fingerprint}, ~${updatedStatus.encryption.groverMarginBits}-bit quantum margin). Aapki asli passphrase kabhi save nahi hoti.`
              : `Encryption key locked with ${updatedStatus.encryption.algorithm} (ID ${updatedStatus.encryption.fingerprint}, ${updatedStatus.encryption.strengthLabel}, ~${updatedStatus.encryption.groverMarginBits}-bit post-quantum margin). Your raw passphrase is never stored or echoed back.`;
          } catch (err) {
            controlReply = err instanceof Error ? err.message : 'Please use a stronger key (8+ characters).';
          }
        } else if (controlCmd.kind === 'clear_key') {
          updatedStatus = clearTenantEncryptionKey(privacyTenantKey);
          controlReply = isHiTop
            ? 'Active encryption key memory se hata di gayi hai.'
            : 'Custom encryption key cleared from active memory.';
        } else if (controlCmd.kind === 'privacy_status') {
          controlReply = formatPrivacyStatusSummary(updatedStatus, typedLangTop);
        }

        // Redact any raw encryption key before saving conversational turn history!
        const safeUserTurn = controlCmd.kind === 'set_key' ? redactSecretFromText(message) : message;
        saveConversationMemory(memoryScope, senderKey, {
          userTurn: safeUserTurn,
          assistantTurn: controlReply,
          activeTopic: 'chat',
        });

        const controlGraph = recordContextTransition(privacyTenantKey, {
          mode: 'self_control',
          topic: controlCmd.kind === 'set_key' || controlCmd.kind === 'clear_key' ? 'encryption' : 'privacy_control',
          emotion: extracted.emotion,
          outcome: 'control_applied',
          conclusion: 'policy_updated',
        });

        return res.json({
          reply: controlReply,
          should_reply: true,
          moment: 'open_chat',
          language: typedLangTop,
          used_gemini: false,
          assistant_name: persona.assistantName,
          turn_count: Math.floor(((getConversationMemory(memoryScope, senderKey)?.turns.length) || 0) / 2),
          recent_count: getConversationMemory(memoryScope, senderKey)?.recentReplies.length || 0,
          quick_replies: updatedStatus.autoReplyEnabled
            ? [
                { id: 'priv-status', label: 'Privacy status', text: 'privacy status' },
                { id: 'pause-bot', label: 'Auto-reply OFF', text: 'auto reply off' },
              ]
            : [
                { id: 'resume-bot', label: 'Auto-reply ON', text: 'auto reply on' },
                { id: 'priv-status', label: 'Privacy status', text: 'privacy status' },
              ],
          has_news_links: false,
          match_method: 'exact',
          match_confidence: 1,
          matched_phrase: controlCmd.kind,
          emotion: extracted.emotion,
          topic: 'chat',
          privacy_status: updatedStatus,
          context_graph: controlGraph,
          user_memory: userProfile,
          shared_knowledge: sharedKnowledge,
        });
      }

      // Fast O(1) owner-takeover / auto-reply pause suppression in BOTH General and Business modes
      const suppression = isChatSuppressedByOwner(privacyTenantKey, 'assistant', sessionId);
      if (suppression.suppressed) {
        const suppressedGraph = recordContextTransition(privacyTenantKey, {
          mode: isGeneralMode ? 'general' : 'business',
          topic: prior?.activeTopic || 'casual_chat',
          emotion: extracted.emotion,
          outcome: suppression.reason === 'AUTO_REPLY_PAUSED' ? 'auto_reply_paused' : 'paused_by_owner',
          conclusion: 'handed_to_owner',
        });
        return res.json({
          reply: '',
          should_reply: false,
          skip_reason: suppression.reason,
          moment: 'open_chat',
          language: typedLangTop,
          used_gemini: false,
          assistant_name: persona.assistantName,
          turn_count: Math.floor((prior?.turns.length || 0) / 2),
          recent_count: prior?.recentReplies.length || 0,
          quick_replies: [],
          has_news_links: false,
          match_method: 'exact',
          match_confidence: 1,
          matched_phrase: suppression.reason || 'PAUSED',
          emotion: extracted.emotion,
          topic: prior?.activeTopic || 'chat',
          privacy_status: getTenantPrivacyStatus(privacyTenantKey),
          context_graph: suppressedGraph,
          user_memory: userProfile,
          shared_knowledge: sharedKnowledge,
        });
      }

      // Business / Seller Assistant Mode: catalog CRUD via chat, categories, fuzzy/pattern match, Google product lookup
      if (!isGeneralMode) {
        const tenantKey = `user:${req.user!.id}`;
        const catalog = getBusinessCatalog(tenantKey);
        const prodIntent = detectBusinessProductIntent(message, catalog, defaultCurrency);
        const typedLang: 'en' | 'hi-Latn' | 'hi' | 'es' =
          language === 'hi' || language === 'hi-Latn' || language === 'es' ? language : 'en';
        const isHi = typedLang === 'hi-Latn' || typedLang === 'hi';

        if (prodIntent.kind === 'add_product' && prodIntent.addCommand) {
          const added = upsertCatalogProduct(tenantKey, prodIntent.addCommand);
          const updatedCatalog = getBusinessCatalog(tenantKey);
          const reply = isHi
            ? `Badhiya! Maine naya product catalog mein add kar diya hai:\n\n• ${added.name} — ${formatCatalogPrice(added.price, added.currency)}\n  Category: ${added.categoryName}${added.sku ? ` · SKU: ${added.sku}` : ''}${added.description ? `\n  ${added.description}` : ''}\n\nAb customers isey naam, typo ya budget se search kar sakte hain!`
            : `Added to your catalog!\n\n• ${added.name} — ${formatCatalogPrice(added.price, added.currency)}\n  Category: ${added.categoryName}${added.sku ? ` · SKU: ${added.sku}` : ''}${added.description ? `\n  ${added.description}` : ''}\n\nCustomers can now find it by name, typos, category, or budget filter.`;

          saveConversationMemory(memoryScope, senderKey, {
            userTurn: message,
            assistantTurn: reply,
            activeTopic: 'chat',
          });

          return res.json({
            reply,
            should_reply: true,
            moment: 'open_chat',
            language: typedLang,
            used_gemini: false,
            assistant_name: persona.assistantName,
            turn_count: Math.floor(((getConversationMemory(memoryScope, senderKey)?.turns.length) || 0) / 2),
            recent_count: getConversationMemory(memoryScope, senderKey)?.recentReplies.length || 0,
            quick_replies: [
              { id: 'show-cats', label: 'Show categories', text: 'Show categories' },
              { id: 'view-all', label: 'View catalog', text: 'Show all products' },
              { id: 'google-added', label: 'Check Google info', text: `Google ${added.name}` },
            ],
            has_news_links: false,
            match_method: 'exact',
            match_confidence: 0.99,
            matched_phrase: added.name,
            emotion: extracted.emotion,
            topic: 'chat',
            catalog_updated: true,
            catalog: updatedCatalog,
            context_graph: recordContextTransition(privacyTenantKey, {
              mode: 'business',
              topic: 'catalog_add',
              emotion: extracted.emotion,
              outcome: 'catalog_matched',
              conclusion: 'resolved',
            }),
            user_memory: userProfile,
            shared_knowledge: sharedKnowledge,
          });
        }

        if (prodIntent.kind === 'list_categories') {
          const catResp = formatCatalogCategoriesReply(catalog, typedLang);
          saveConversationMemory(memoryScope, senderKey, {
            userTurn: message,
            assistantTurn: catResp.reply,
            activeTopic: 'chat',
          });
          return res.json({
            reply: catResp.reply,
            should_reply: true,
            moment: 'open_chat',
            language: typedLang,
            used_gemini: false,
            assistant_name: persona.assistantName,
            turn_count: Math.floor(((getConversationMemory(memoryScope, senderKey)?.turns.length) || 0) / 2),
            recent_count: getConversationMemory(memoryScope, senderKey)?.recentReplies.length || 0,
            quick_replies: catResp.quickReplies,
            has_news_links: false,
            match_method: 'exact',
            match_confidence: 0.95,
            matched_phrase: 'categories',
            emotion: extracted.emotion,
            topic: 'chat',
            user_memory: userProfile,
            shared_knowledge: sharedKnowledge,
          });
        }

        if (prodIntent.kind === 'list_products') {
          const topMatches = catalog.products.slice(0, 6).map((p) => ({
            product: p,
            score: 1,
            matchedBy: 'category' as const,
            evidence: p.categoryName,
          }));
          const prodResp = formatProductSearchReply({
            matches: topMatches,
            query: 'our catalog',
            language: typedLang,
            catalog,
          });
          saveConversationMemory(memoryScope, senderKey, {
            userTurn: message,
            assistantTurn: prodResp.reply,
            activeTopic: 'chat',
          });
          return res.json({
            reply: prodResp.reply,
            should_reply: true,
            moment: 'open_chat',
            language: typedLang,
            used_gemini: false,
            assistant_name: persona.assistantName,
            turn_count: Math.floor(((getConversationMemory(memoryScope, senderKey)?.turns.length) || 0) / 2),
            recent_count: getConversationMemory(memoryScope, senderKey)?.recentReplies.length || 0,
            quick_replies: prodResp.quickReplies,
            has_news_links: prodResp.hasLinks,
            match_method: 'exact',
            match_confidence: 0.94,
            matched_phrase: 'catalog',
            emotion: extracted.emotion,
            topic: 'chat',
            product_matches: topMatches,
            user_memory: userProfile,
            shared_knowledge: sharedKnowledge,
          });
        }

        if (prodIntent.kind === 'google_product_fetch' && prodIntent.googleQuery) {
          const [googleItems, localMatches] = await Promise.all([
            fetchGoogleProductInfo({ query: prodIntent.googleQuery, maxItems: 3 }),
            Promise.resolve(
              matchProductsInCatalog(prodIntent.googleQuery, catalog, { limit: 3 }).filter(
                (m) => m.matchedBy !== 'category' && m.score >= 0.65
              )
            ),
          ]);
          const reply = formatGoogleProductLookupReply(googleItems, {
            query: prodIntent.googleQuery,
            language: typedLang,
            inCatalogCount: localMatches.length,
          });
          const quickReplies =
            localMatches.length > 0
              ? [
                  { id: 'show-local', label: 'Show matching items', text: localMatches[0].product.name },
                  { id: 'browse-cats', label: 'Show categories', text: 'Show categories' },
                ]
              : [
                  { id: 'browse-cats', label: 'Show categories', text: 'Show categories' },
                  { id: 'add-hint', label: 'Add to catalog', text: `add product ${prodIntent.googleQuery} category General price 999` },
                ];
          saveConversationMemory(memoryScope, senderKey, {
            userTurn: message,
            assistantTurn: reply,
            activeTopic: 'news',
          });
          return res.json({
            reply,
            should_reply: true,
            moment: 'open_chat',
            language: typedLang,
            used_gemini: false,
            assistant_name: persona.assistantName,
            turn_count: Math.floor(((getConversationMemory(memoryScope, senderKey)?.turns.length) || 0) / 2),
            recent_count: getConversationMemory(memoryScope, senderKey)?.recentReplies.length || 0,
            quick_replies: quickReplies,
            has_news_links: googleItems.length > 0,
            match_method: 'regex',
            match_confidence: 0.92,
            matched_phrase: prodIntent.googleQuery,
            emotion: extracted.emotion,
            topic: 'news',
            product_matches: localMatches,
            user_memory: userProfile,
            shared_knowledge: sharedKnowledge,
          });
        }

        if (
          prodIntent.kind === 'product_search' ||
          prodIntent.kind === 'browse_category' ||
          prodIntent.kind === 'price_check'
        ) {
          const matches = matchProductsInCatalog(message, catalog, {
            limit: 5,
            onlyInStock: prodIntent.onlyInStock,
            maxPrice: prodIntent.maxPrice,
            minPrice: prodIntent.minPrice,
          });
          const prodResp = formatProductSearchReply({
            matches,
            query: prodIntent.query,
            language: typedLang,
            catalog,
          });
          const bestMatch = matches[0];
          saveConversationMemory(memoryScope, senderKey, {
            userTurn: message,
            assistantTurn: prodResp.reply,
            activeTopic: 'chat',
          });
          return res.json({
            reply: prodResp.reply,
            should_reply: true,
            moment: 'open_chat',
            language: typedLang,
            used_gemini: false,
            assistant_name: persona.assistantName,
            turn_count: Math.floor(((getConversationMemory(memoryScope, senderKey)?.turns.length) || 0) / 2),
            recent_count: getConversationMemory(memoryScope, senderKey)?.recentReplies.length || 0,
            quick_replies: prodResp.quickReplies,
            has_news_links: prodResp.hasLinks,
            match_method: bestMatch?.matchedBy === 'fuzzy_typo' ? 'fuzzy_ensemble' : 'regex',
            match_confidence: bestMatch?.score ?? 0.65,
            matched_phrase: bestMatch?.product.name || prodIntent.categoryHint || prodIntent.query,
            emotion: extracted.emotion,
            topic: 'chat',
            product_matches: matches,
            context_graph: recordContextTransition(privacyTenantKey, {
              mode: 'business',
              topic: prodIntent.kind === 'price_check' ? 'pricing' : 'product_query',
              emotion: extracted.emotion,
              outcome: 'catalog_matched',
              conclusion: matches.length > 0 ? 'followup_likely' : 'awaiting_choice',
            }),
            user_memory: userProfile,
            shared_knowledge: sharedKnowledge,
          });
        }
      }

      const tenantContextGraph = getContextGraphSnapshot(privacyTenantKey);
      const result = await generateConversationalAssistantReply({
        incomingText: message,
        targetLanguage: language,
        persona,
        turns: prior?.turns || [],
        recentReplies: prior?.recentReplies || [],
        moment,
        businessContext,
        welcomeMessage,
        senderName: senderName || userProfile?.preferredName || undefined,
        isGeneralMode,
        activeTopic: prior?.activeTopic,
        recentEmotions: prior?.recentEmotions,
        recommendedTitles: prior?.recommendedTitles,
        rollingSummary: prior?.rollingSummary,
        userProfile,
        sharedKnowledge,
        contextGraph: tenantContextGraph,
        lastAssistantMessage,
      });

      const resolvedTopic = result.topic || prior?.activeTopic || 'chat';
      const resolvedEmotion = result.emotion || extracted.emotion;

      if (result.shouldReply === false || !result.reply.trim()) {
        const skipReasonStr = String(result.skipReason || 'LOW_CONVERSATIONAL_WEIGHT');
        const skipGraph = recordContextTransition(privacyTenantKey, {
          mode: isGeneralMode ? 'general' : 'business',
          topic: skipReasonStr.includes('EMOJI')
            ? 'emoji_only'
            : skipReasonStr.includes('CLOSED') || skipReasonStr.includes('BACKCHANNEL')
              ? 'closed_ack'
              : resolvedTopic,
          emotion: resolvedEmotion,
          outcome: 'silent_realistic',
          conclusion: 'closed',
        });
        return res.json({
          reply: '',
          should_reply: false,
          skip_reason: result.skipReason || 'LOW_CONVERSATIONAL_WEIGHT',
          analysis: result.analysis,
          moment: result.moment,
          language: result.language,
          used_gemini: false,
          assistant_name: persona.assistantName,
          turn_count: Math.floor((prior?.turns.length || 0) / 2),
          recent_count: prior?.recentReplies.length || 0,
          quick_replies: [],
          has_news_links: false,
          match_method: result.match.matchedBy,
          match_confidence: result.match.confidence,
          matched_phrase: result.match.matchedPhrase,
          emotion: resolvedEmotion,
          topic: resolvedTopic,
          context_graph: skipGraph,
          user_memory: userProfile,
          shared_knowledge: sharedKnowledge,
        });
      }

      saveConversationMemory(memoryScope, senderKey, {
        userTurn: message,
        assistantTurn: result.reply,
        activeTopic: resolvedTopic,
        emotion: resolvedEmotion,
        recommendedTitles: result.recommendedTitles,
      });

      const learned = recordConversationLearning({
        userKey: knowledgeUserKey,
        extracted,
        topic: resolvedTopic,
        emotion: resolvedEmotion,
        recommendedTitles: result.recommendedTitles,
        contributeToShared: true,
      });

      const updatedGraph = recordContextTransition(privacyTenantKey, {
        mode: isGeneralMode ? 'general' : 'business',
        topic: result.hasNewsLinks ? 'news' : resolvedTopic === 'gk' ? 'india_states' : resolvedTopic,
        emotion: resolvedEmotion,
        outcome: result.hasNewsLinks ? 'news_grounded' : 'answered',
        conclusion: result.quickReplies.length > 0 ? 'followup_likely' : 'resolved',
      });

      const updatedMemory = getConversationMemory(memoryScope, senderKey);
      const updatedShared = getSharedKnowledgeSnapshot();

      return res.json({
        reply: result.reply,
        should_reply: true,
        analysis: result.analysis,
        moment: result.moment,
        language: result.language,
        used_gemini: result.usedGemini,
        assistant_name: persona.assistantName,
        turn_count: Math.floor((updatedMemory?.turns.length || 0) / 2),
        recent_count: updatedMemory?.recentReplies.length || 0,
        quick_replies: result.quickReplies,
        has_news_links: Boolean(result.hasNewsLinks),
        match_method: result.match.matchedBy,
        match_confidence: result.match.confidence,
        matched_phrase: result.match.matchedPhrase,
        emotion: resolvedEmotion,
        topic: resolvedTopic,
        context_graph: updatedGraph,
        calibrated_confidence: result.analysis?.calibratedConfidence,
        grounding_score: result.analysis?.grounding?.score,
        user_memory: learned.profile,
        shared_knowledge: updatedShared,
      });
    } catch (err) {
      console.error('Assistant chat error:', err);
      return res.status(500).json({ error: 'Assistant could not reply right now. Please try again.' });
    }
  });

  app.get('/api/assistant/memory', authMiddleware, async (req: AuthedRequest, res) => {
    const knowledgeUserKey = `user:${req.user!.id}`;
    return res.json({
      user_memory: getUserKnowledgeProfile(knowledgeUserKey),
      shared_knowledge: getSharedKnowledgeSnapshot(),
      context_graph: getContextGraphSnapshot(knowledgeUserKey),
    });
  });

  app.delete('/api/assistant/memory', authMiddleware, async (req: AuthedRequest, res) => {
    const knowledgeUserKey = `user:${req.user!.id}`;
    const cleared = clearUserKnowledgeProfile(knowledgeUserKey);
    return res.json({
      cleared,
      shared_knowledge: getSharedKnowledgeSnapshot(),
    });
  });

  app.post('/api/assistant/reset', authMiddleware, async (req: AuthedRequest, res) => {
    const sessionId = sanitizeSessionId(req.body?.session_id);
    const channelId = typeof req.body?.channel_id === 'string' ? req.body.channel_id.trim() : '';
    const requestedMode =
      req.body?.mode === 'business'
        ? 'business'
        : req.body?.mode === 'general'
          ? 'general'
          : null;
    const modesToClear: Array<'general' | 'business'> = requestedMode
      ? [requestedMode]
      : ['general', 'business'];

    const baseScopes = new Set<string>([`assistant:${req.user!.id}`]);
    for (const m of modesToClear) {
      baseScopes.add(`assistant:${req.user!.id}:${m}`);
    }
    if (channelId && isValidUuid(channelId)) {
      baseScopes.add(`assistant:${req.user!.id}:${channelId}`);
      for (const m of modesToClear) {
        baseScopes.add(`assistant:${req.user!.id}:${channelId}:${m}`);
      }
    }
    for (const scope of baseScopes) {
      clearConversationMemory(scope, sessionId);
    }
    return res.json({ reset: true, session_id: sessionId, cleared_scopes: baseScopes.size });
  });
}
