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

    let businessContext: string | undefined;
    let welcomeMessage: string | undefined;
    let isGeneralMode = true;
    let memoryScope = `assistant:${req.user!.id}`;

    if (channelId && isValidUuid(channelId)) {
      const device = await findUserDevice(channelId, req.user!.id).catch(() => null);
      if (device) {
        isGeneralMode = (device.channel_summary?.business_mode || 'general') === 'general';
        businessContext = isGeneralMode ? undefined : device.system_prompt?.trim() || undefined;
        welcomeMessage = isGeneralMode ? undefined : device.welcome_message?.trim() || undefined;
        memoryScope = `assistant:${req.user!.id}:${device.id}`;
      }
    }

    const senderKey = sessionId;
    const prior = getConversationMemory(memoryScope, senderKey);
    const matchInfo = matchConversationalIntent(message);
    const moment = matchInfo.moment || 'open_chat';
    const language = matchInfo.language;

    try {
      const senderName =
        typeof req.body?.sender_name === 'string'
          ? req.body.sender_name.trim().slice(0, 40)
          : undefined;
      const result = await generateConversationalAssistantReply({
        incomingText: message,
        targetLanguage: language,
        persona,
        turns: prior?.turns || [],
        recentReplies: prior?.recentReplies || [],
        moment,
        businessContext,
        welcomeMessage,
        senderName: senderName || undefined,
        isGeneralMode,
      });

      saveConversationMemory(memoryScope, senderKey, {
        userTurn: message,
        assistantTurn: result.reply,
      });

      const updatedMemory = getConversationMemory(memoryScope, senderKey);

      return res.json({
        reply: result.reply,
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
      });
    } catch (err) {
      console.error('Assistant chat error:', err);
      return res.status(500).json({ error: 'Assistant could not reply right now. Please try again.' });
    }
  });

  app.post('/api/assistant/reset', authMiddleware, async (req: AuthedRequest, res) => {
    const sessionId = sanitizeSessionId(req.body?.session_id);
    const channelId = typeof req.body?.channel_id === 'string' ? req.body.channel_id.trim() : '';
    const memoryScope =
      channelId && isValidUuid(channelId)
        ? `assistant:${req.user!.id}:${channelId}`
        : `assistant:${req.user!.id}`;
    clearConversationMemory(memoryScope, sessionId);
    return res.json({ reset: true, session_id: sessionId });
  });
}
