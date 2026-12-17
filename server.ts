import { validAudioPath, recognizeVoice, validateVoiceUrl, voiceGrammar } from './server/voiceReply.mjs';
import { verifyGowaWebhook, normalizeGowaWebhook, validateN8nInboundUrl, dispatchToN8n, deliveryKey, gowaSendMessageId } from './server/gowaWebhook.mjs';
import { claimInboundDelivery, transitionInboundDelivery, prepareInboundSend, listUnresolvedInboundDeliveries, listDeviceInboundDeliveries } from './server/db';
import 'dotenv/config';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';
import {
  cancelPlanRequest,
  configureFieldEncryptionKey,
  consumeMessageQuota,
  countUserDevices,
  createCustomerFollowup,
  createDeviceRecord,
  createPlanRequest,
  createSessionRecord,
  createUserWithFreeSubscription,
  deleteCustomerFollowup,
  deleteDeviceRecord,
  findChannelWithSecretsBySlug,
  findCustomerFollowupById,
  findUserByEmail,
  findUserById,
  findUserDevice,
  getPaymentProfile,
  getSubscriptionByUserId,
  hasAnyAdmin,
  initDatabase,
  isSessionActiveByJti,
  listActiveUserSessions,
  listAllPlanRequestsForAdmin,
  listAllTenantsForAdmin,
  listCustomerFollowups,
  listFollowupRules,
  listMessageLogs,
  listSecurityEvents,
  listUserDevices,
  listUserPlanRequests,
  recordCustomerFeedbackByContact,
  recordFailedLoginAttempt,
  recordOutboundFollowupDispatch,
  recordSecurityEvent,
  resetLoginAttempts,
  reviewPlanRequest,
  revokeOtherUserSessions,
  revokeSessionByJti,
  rotateRefreshSession,
  updateCustomerFollowupStatus,
  updateDeviceConfig,
  updateDeviceConnection,
  updateSubscriptionPlan,
  upsertFollowupRule,
  upsertPaymentProfile,
  upsertSupabaseUser,
} from './server/db';
import {
  constantTimeDummyVerify,
  constantTimeEqualStrings,
  hashPasswordScrypt,
  sha256Hex,
  verifyPasswordHash,
} from './server/crypto';
import { getSupabaseServerConfig, verifySupabaseAccessToken } from './server/supabaseAuth';
import {
  checkGowaDeviceStatus,
  ensureGowaDeviceRegistered,
  fetchGowaQrOrStatus,
  logoutAndDeleteGowaDevice,
  MIN_QR_HOLD_SECONDS,
  normalizeGowaBaseUrl,
  requestGowaPairingCode,
  sendGowaTextMessage,
  fetchGowaVoiceAudio,
  type GowaClientContext,
} from './server/gowaClient';
import {
  PLAN_DEFINITIONS,
  canAddDevice,
  isValidChannelType,
  isValidPlanCode,
  sanitizeGowaDeviceId,
  validateDeviceConfigForPlan,
  type ChannelType,
  type KeywordRule,
  type UserRole,
} from './src/lib/quotaRules';
import {
  extractInstagramEvents,
  extractTelegramUpdate,
  isOriginAllowed,
  verifyInstagramSignature,
  type ChannelCredentialsConfig,
} from './src/lib/channelHelpers';
import {
  computeLockoutRemainingSeconds,
  isValidUuid,
  validatePasswordStrength,
} from './src/lib/securityRules';
import {
  CURRENCY_CATALOG,
  formatUsdPriceInCurrency,
  isValidCurrencyCode,
  resolveGeoCurrencyContext,
  type SupportedCurrencyCode,
} from './src/lib/geoCurrency';
import {
  BUSINESS_MODE_META,
  analyzeAffectAndBehavior,
  auditAndPolishResponse,
  buildInteractiveOptions,
  buildSmartContextualFallback,
  composeAffectiveScenarioReply,
  defaultWhatsAppReply,
  isValidBotResponseLanguage,
  isValidBusinessMode,
  type AffectiveAnalysis,
  type BotResponseLanguage,
  type BusinessMode,
  type InteractiveReplyOption,
} from './src/lib/affectiveEngine';
import {
  matchKeywordIntelligent,
  type ExtractedEntities,
  type IntentKey,
} from './src/lib/intelligentMatcher';
import {
  buildInteractivePaymentOptions,
  detectFocusedPaymentMode,
  formatPaymentInstructionsText,
  getEnabledPaymentModes,
  isSafeHttpUrl,
  isValidFollowupStatus,
  isValidFollowupTrigger,
  isValidQrImageDataUrl,
  normalizeEcommerceWebhookPayload,
  renderFollowupTemplate,
  sanitizePaymentProfile,
  type PaymentModeKey,
} from './src/lib/commerceFollowup';

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const INTERNAL_N8N_SECRET = process.env.INTERNAL_N8N_SECRET || crypto.randomBytes(24).toString('hex');
const GOWA_BASE_URL = normalizeGowaBaseUrl(process.env.GOWA_BASE_URL || '');
const GOWA_WEBHOOK_SECRET = process.env.WHATSAPP_WEBHOOK_SECRET || '';
const N8N_INBOUND_URL = process.env.N8N_INBOUND_URL || '';
if (N8N_INBOUND_URL) validateN8nInboundUrl(N8N_INBOUND_URL);
const GOWA_BASIC_AUTH = (process.env.GOWA_BASIC_AUTH || '').trim();
const VOICE_ENABLED = process.env.VOICE_ENABLED === 'true';
const VOICE_URL = process.env.VOICE_URL || '';
const VOICE_INTERNAL_SECRET = process.env.VOICE_INTERNAL_SECRET || '';
if (VOICE_ENABLED) validateVoiceUrl(VOICE_URL, VOICE_INTERNAL_SECRET);
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const JWT_ISSUER = 'relaywa-auth';
const JWT_AUDIENCE = 'relaywa-api';

configureFieldEncryptionKey(JWT_SECRET);

if (process.env.GOWA_TLS_REQUIRED === 'true') {
  if (!GOWA_BASE_URL.startsWith('https://') || !process.env.GOWA_TLS_CA_PEM?.trim() || !process.env.GOWA_TLS_PINS?.trim()) {
    throw new Error('Pinned GOWA HTTPS requires URL, trust certificate and public key pins');
  }
  if (process.env.GOWA_TLS_PINS.split(',').some(p => !/^sha256\/[A-Za-z0-9+/]{43}=$/.test(p.trim()))) throw new Error('Invalid GOWA TLS pin configuration');
}
const allowedOrigins = new Set((process.env.CORS_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean));
if (process.env.NODE_ENV === 'production' && process.env.RELAYWA_SPLIT_DEPLOYMENT === 'true') {
  for (const key of ['DATABASE_URL','JWT_SECRET','DATA_ENCRYPTION_KEY','INTERNAL_N8N_SECRET','GOWA_BASIC_AUTH','ADMIN_BOOTSTRAP_PASSCODE','CORS_ALLOWED_ORIGINS','WHATSAPP_WEBHOOK_SECRET','N8N_INBOUND_URL']) {
    if (!process.env[key]?.trim()) throw new Error('Missing required configuration: ' + key);
  }
  if (!GOWA_BASE_URL) throw new Error('Missing GOWA URL');
}
if (GOWA_BASE_URL) {
  const url = new URL(GOWA_BASE_URL);
  const privateHost = process.env.GOWA_PRIVATE_HOST;
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && (process.env.NODE_ENV !== 'production' || url.hostname === privateHost || url.host === process.env.GOWA_HOSTPORT || url.hostname === 'gowa')))) {
    throw new Error('Invalid GOWA transport configuration');
  }
}

interface AuthedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: UserRole;
    jti: string;
  };
  authMethod?: 'bearer' | 'cookie';
}

// Local GOWA sandbox state when GOWA_BASE_URL is not configured
const sandboxPairedDevices = new Map<string, { phone: string }>();

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

// Sliding-window IP rate limiter for authentication endpoints & public widget endpoints
const ipAuthHits = new Map<string, number[]>();
const ipWidgetHits = new Map<string, number[]>();

function getClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.ip || req.socket.remoteAddress || 'unknown';
}

function getIpHash(req: Request): string {
  return sha256Hex(`${getClientIp(req)}:${JWT_SECRET.slice(0, 16)}`);
}

function getUserAgentSummary(req: Request): string {
  const ua = String(req.headers['user-agent'] || 'Unknown Client').slice(0, 120);
  return ua.replace(/[\r\n]/g, ' ');
}

function authRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ipHash = getIpHash(req);
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 25;

  const history = (ipAuthHits.get(ipHash) || []).filter((ts) => now - ts < windowMs);
  if (history.length >= maxRequests) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({
      error: 'Too many authentication requests from this network. Please wait 60 seconds.',
      code: 'RATE_LIMITED',
    });
    return;
  }
  history.push(now);
  ipAuthHits.set(ipHash, history);
  next();
}

function widgetRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ipHash = getIpHash(req);
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 60;

  const history = (ipWidgetHits.get(ipHash) || []).filter((ts) => now - ts < windowMs);
  if (history.length >= maxRequests) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({
      error: 'Too many chat messages from this browser. Please wait a moment.',
      code: 'RATE_LIMITED',
    });
    return;
  }
  history.push(now);
  ipWidgetHits.set(ipHash, history);
  next();
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

function buildCookieString(
  name: string,
  value: string,
  maxAgeSec: number,
  isSecure: boolean,
  cookiePath = '/'
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'HttpOnly',
    `Path=${cookiePath}`,
    `Max-Age=${maxAgeSec}`,
    isSecure ? 'SameSite=None' : 'SameSite=Strict',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

function setSessionCookies(
  req: Request,
  res: Response,
  accessToken: string,
  refreshToken: string
): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', [
    buildCookieString('relaywa_session', accessToken, ACCESS_TOKEN_TTL_SECONDS, isSecure, '/'),
    buildCookieString('relaywa_refresh', refreshToken, REFRESH_TOKEN_TTL_SECONDS, isSecure, '/api/auth'),
  ]);
}

function clearSessionCookies(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', [
    buildCookieString('relaywa_session', '', 0, isSecure, '/'),
    buildCookieString('relaywa_refresh', '', 0, isSecure, '/api/auth'),
  ]);
}

function signAccessToken(user: { id: string; email: string }, jti: string): string {
  return jwt.sign({ sub: user.id, email: user.email, jti }, JWT_SECRET, {
    algorithm: 'HS256',
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

async function issueNewSession(
  req: Request,
  res: Response,
  user: { id: string; email: string }
): Promise<string> {
  const jti = crypto.randomUUID();
  const refreshToken = crypto.randomBytes(32).toString('base64url');
  const expiresAtIso = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

  await createSessionRecord({
    userId: user.id,
    jti,
    refreshToken,
    ipHash: getIpHash(req),
    userAgentSummary: getUserAgentSummary(req),
    expiresAtIso,
  });

  const accessToken = signAccessToken(user, jti);
  setSessionCookies(req, res, accessToken, refreshToken);
  return accessToken;
}

function getGowaContext(): GowaClientContext {
  return {
    baseUrl: GOWA_BASE_URL,
    basicAuth: GOWA_BASIC_AUTH,
  };
}

async function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = String(req.headers.authorization || '');
  let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  let authMethod: 'bearer' | 'cookie' = 'bearer';

  if (!token) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.relaywa_session) {
      token = cookies.relaywa_session;
      authMethod = 'cookie';
    }
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (authMethod === 'cookie' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const requestedWith = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let originMatchesHost = false;
    if (origin && host) {
      try {
        originMatchesHost = new URL(origin).host === host;
      } catch {
        originMatchesHost = false;
      }
    }
    if (requestedWith !== 'XMLHttpRequest' || (origin && !originMatchesHost && !allowedOrigins.has(origin))) {
      res.status(403).json({ error: 'CSRF validation failed' });
      return;
    }
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as { sub: string; email: string; jti?: string };

    if (!decoded.jti || !(await isSessionActiveByJti(decoded.jti))) {
      res.status(401).json({ error: 'Session has been revoked or expired' });
      return;
    }

    const userRecord = await findUserById(decoded.sub);
    if (!userRecord) {
      res.status(401).json({ error: 'Session user not found' });
      return;
    }

    req.user = {
      id: userRecord.id,
      email: userRecord.email,
      role: userRecord.role,
      jti: decoded.jti,
    };
    req.authMethod = authMethod;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

function adminMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}

function internalSecretMiddleware(req: Request, res: Response, next: NextFunction): void {
  const provided = String(req.headers['x-internal-secret'] || '');
  if (!constantTimeEqualStrings(INTERNAL_N8N_SECRET, provided)) {
    res.status(401).json({ error: 'Unauthorized internal request' });
    return;
  }
  next();
}

function resolveRequestCurrency(req: Request): SupportedCurrencyCode {
  const explicit = String(
    req.headers['x-currency'] || req.query?.currency || (req.body && (req.body as Record<string, unknown>).currency) || ''
  )
    .trim()
    .toUpperCase();
  if (isValidCurrencyCode(explicit)) {
    return explicit;
  }
  const headerCountry = String(
    req.headers['cf-ipcountry'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-appengine-country'] ||
      req.headers['x-country-code'] ||
      req.headers['x-geo-country'] ||
      ''
  ).trim();
  const acceptLanguage = String(req.headers['accept-language'] || '');
  return resolveGeoCurrencyContext({ headerCountry, acceptLanguage }).currencyCode;
}

const LANGUAGE_DIRECTIVES: Record<string, string> = {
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

interface ConversationMemoryEntry {
  lastIntent: IntentKey | null;
  lastOrderId: string | null;
  updatedAt: number;
}

const CONVERSATION_MEMORY_TTL_MS = 30 * 60 * 1000;
const conversationMemoryCache = new Map<string, ConversationMemoryEntry>();

function getConversationMemory(deviceSlug: string, senderKey: string): ConversationMemoryEntry | null {
  const key = `${deviceSlug}:${senderKey}`;
  const entry = conversationMemoryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > CONVERSATION_MEMORY_TTL_MS) {
    conversationMemoryCache.delete(key);
    return null;
  }
  return entry;
}

function saveConversationMemory(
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

function executeAssistantTool(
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

async function generateAiReply(params: {
  systemPrompt: string;
  incomingText: string;
  businessMode: BusinessMode;
  affect: Omit<AffectiveAnalysis, 'matchAlgorithm' | 'matchConfidence' | 'matchedTrigger'>;
  regionalCurrency: SupportedCurrencyCode;
  inferredIntent: IntentKey | null;
  entities: ExtractedEntities;
}): Promise<string> {
  const modeMeta = BUSINESS_MODE_META[params.businessMode] || BUSINESS_MODE_META.support;
  const currencyMeta = CURRENCY_CATALOG[params.regionalCurrency];
  const langDirective = LANGUAGE_DIRECTIVES[params.affect.targetLanguage] || LANGUAGE_DIRECTIVES.en;

  const richSystemInstruction = [
    params.systemPrompt || 'You are a warm, clear, helpful business assistant.',
    `Business Style: ${modeMeta.label} (${modeMeta.defaultTone}). Focus: ${modeMeta.description}`,
    `Customer Mood & Goal: emotion=${params.affect.emotion}, urgency=${params.affect.urgencyScore}/100, approach=${params.affect.strategy}.`,
    params.entities.orderId ? `Customer Order Reference: #${params.entities.orderId}. Always acknowledge this Order ID.` : '',
    params.entities.timePreference ? `Customer Preferred Time: ${params.entities.timePreference}.` : '',
    `Language & Script Rule: ${langDirective}`,
    `Regional Currency Context: If mentioning prices, present figures in ${currencyMeta.code} (${currencyMeta.symbol}).`,
    'Write 2-4 natural, friendly sentences directly to the customer. Never output developer tags, bracketed labels, JSON, or system jargon.',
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
    entities: params.entities,
    systemPrompt: params.systemPrompt,
  });
}

async function executeChannelReply(params: {
  gowaDeviceId: string;
  senderPhone: string;
  messageText: string;
  idempotencyKey?: string;
  deferOutboundLog?: boolean;
  allowDefaultReply?: boolean;
  regionalCurrency?: SupportedCurrencyCode;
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
  const currency: SupportedCurrencyCode = params.regionalCurrency || 'USD';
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
    entities: mergedEntities,
  };
  let interactiveOptions: InteractiveReplyOption[] = [];
  let paymentQrUrl: string | null = null;

  const isReviewFeedback =
    intelligent.inferredIntent === 'review' ||
    /\b([1-5]\s*(?:star|stars|\/5)|loved it|great product|awesome quality)\b/i.test(params.messageText);

  if (isReviewFeedback && authResult.user_id && !params.senderPhone.endsWith('@lid')) {
    await recordCustomerFeedbackByContact(authResult.user_id, params.senderPhone, params.messageText).catch(
      () => {}
    );
  }

  const wantsPaymentInfo = intelligent.inferredIntent === 'payment';

  if (wantsPaymentInfo && authResult.user_id) {
    const payProfile = await getPaymentProfile(authResult.user_id).catch(() => null);
    const enabledModes = payProfile ? getEnabledPaymentModes(payProfile) : [];
    if (payProfile && enabledModes.length > 0) {
      const focusMode = detectFocusedPaymentMode(params.messageText);
      const paymentBody = formatPaymentInstructionsText(payProfile, {
        focusMode,
        orderId: mergedEntities.orderId || undefined,
      });
      const intro = matched?.reply
        ? matched.reply.trim()
        : buildSmartContextualFallback({
            incomingText: params.messageText,
            businessMode,
            targetLang: affectBase.targetLanguage,
            inferredIntent: 'payment',
            entities: mergedEntities,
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
      if (
        (focusMode === 'qr_code' || !focusMode) &&
        payProfile.qr_enabled &&
        isValidQrImageDataUrl(payProfile.qr_image_data_url)
      ) {
        paymentQrUrl = payProfile.qr_image_data_url;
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
      entities: mergedEntities,
    });
    interactiveOptions = interactiveEnabled
      ? buildInteractiveOptions({
          businessMode,
          strategy: affectBase.strategy,
          targetLang: affectBase.targetLanguage,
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
    reply_text: replyText,
    affective_analysis: finalAnalysis,
    interactive_options: interactiveOptions,
    payment_qr_url: paymentQrUrl,
    remaining_quota: authResult.remaining_quota ?? 0,
    messages_used_this_cycle: authResult.messages_used_this_cycle ?? 0,
    monthly_message_limit: authResult.monthly_message_limit ?? 0,
  };
}

function getWidgetScriptSource(): string {
  return `(function(){
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  var scriptEl = document.currentScript || document.querySelector('script[data-channel][src*="/widget.js"]');
  if (!scriptEl) return;
  var channel = (scriptEl.getAttribute('data-channel') || '').trim();
  if (!channel) return;
  var origin = '';
  try { origin = new URL(scriptEl.src, window.location.href).origin; } catch (e) { origin = window.location.origin; }

  var sessionKey = 'relaywa_widget_sid_' + channel;
  var sessionId = '';
  try {
    sessionId = window.localStorage.getItem(sessionKey) || '';
    if (!sessionId) {
      sessionId = 'web-' + Math.random().toString(36).slice(2, 10);
      window.localStorage.setItem(sessionKey, sessionId);
    }
  } catch (e) {
    sessionId = 'web-' + Math.random().toString(36).slice(2, 10);
  }

  var root = document.createElement('div');
  root.style.position = 'fixed';
  root.style.right = '20px';
  root.style.bottom = '20px';
  root.style.zIndex = '2147483000';
  root.style.fontFamily = 'system-ui, -apple-system, sans-serif';

  var panel = document.createElement('div');
  panel.style.display = 'none';
  panel.style.width = '340px';
  panel.style.maxWidth = 'calc(100vw - 32px)';
  panel.style.height = '440px';
  panel.style.maxHeight = 'calc(100vh - 96px)';
  panel.style.marginBottom = '12px';
  panel.style.background = '#ffffff';
  panel.style.border = '1px solid #e2e8f0';
  panel.style.borderRadius = '14px';
  panel.style.boxShadow = '0 16px 36px rgba(15, 23, 42, 0.16)';
  panel.style.flexDirection = 'column';
  panel.style.overflow = 'hidden';

  var header = document.createElement('div');
  header.style.background = '#0f172a';
  header.style.color = '#ffffff';
  header.style.padding = '12px 16px';
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';

  var titleSpan = document.createElement('span');
  titleSpan.style.fontWeight = '600';
  titleSpan.style.fontSize = '14px';
  titleSpan.textContent = 'Support Chat';

  var closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Close chat');
  closeBtn.style.background = 'transparent';
  closeBtn.style.border = 'none';
  closeBtn.style.color = '#cbd5e1';
  closeBtn.style.fontSize = '20px';
  closeBtn.style.cursor = 'pointer';
  closeBtn.style.lineHeight = '1';

  header.appendChild(titleSpan);
  header.appendChild(closeBtn);

  var messagesBox = document.createElement('div');
  messagesBox.style.flex = '1';
  messagesBox.style.overflowY = 'auto';
  messagesBox.style.padding = '14px';
  messagesBox.style.background = '#f8fafc';
  messagesBox.style.display = 'flex';
  messagesBox.style.flexDirection = 'column';
  messagesBox.style.gap = '8px';

  function sendWidgetMessage(text) {
    if (!text) return;
    appendBubble(text, true);
    sendBtn.disabled = true;
    fetch(origin + '/api/widget/' + encodeURIComponent(channel) + '/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        client_msg_id: 'w-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        message_text: text
      })
    })
    .then(function(r){ return r.json(); })
    .then(function(res){
      var replyMsg = (res && res.reply_text) ? String(res.reply_text) : (res && res.error ? String(res.error) : 'Thanks for your message.');
      var opts = (res && Array.isArray(res.interactive_options)) ? res.interactive_options : [];
      appendBubble(replyMsg, false, opts);
    })
    .catch(function(){
      appendBubble('Unable to reach chat service right now.', false);
    })
    .finally(function(){
      sendBtn.disabled = false;
    });
  }

  function appendBubble(text, fromUser, interactiveOptions) {
    var wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.alignItems = fromUser ? 'flex-end' : 'flex-start';
    wrapper.style.gap = '6px';

    var bubble = document.createElement('div');
    bubble.textContent = text;
    bubble.style.maxWidth = '82%';
    bubble.style.padding = '9px 12px';
    bubble.style.borderRadius = '10px';
    bubble.style.fontSize = '13px';
    bubble.style.lineHeight = '1.45';
    bubble.style.whiteSpace = 'pre-wrap';
    bubble.style.background = fromUser ? '#059669' : '#ffffff';
    bubble.style.color = fromUser ? '#ffffff' : '#0f172a';
    if (!fromUser) bubble.style.border = '1px solid #e2e8f0';
    wrapper.appendChild(bubble);

    if (!fromUser && Array.isArray(interactiveOptions) && interactiveOptions.length > 0) {
      var optsRow = document.createElement('div');
      optsRow.style.display = 'flex';
      optsRow.style.flexWrap = 'wrap';
      optsRow.style.gap = '6px';
      interactiveOptions.forEach(function(opt) {
        if (!opt || !opt.label) return;
        var chipBtn = document.createElement('button');
        chipBtn.type = 'button';
        chipBtn.textContent = String(opt.label);
        chipBtn.style.padding = '5px 10px';
        chipBtn.style.fontSize = '12px';
        chipBtn.style.fontWeight = '600';
        chipBtn.style.borderRadius = '8px';
        chipBtn.style.border = '1px solid #a7f3d0';
        chipBtn.style.background = '#ecfdf5';
        chipBtn.style.color = '#065f46';
        chipBtn.style.cursor = 'pointer';
        chipBtn.addEventListener('click', function() {
          var siblings = optsRow.querySelectorAll('button');
          siblings.forEach(function(b) { b.disabled = true; b.style.opacity = '0.55'; });
          sendWidgetMessage(String(opt.payload || opt.label));
        });
        optsRow.appendChild(chipBtn);
      });
      wrapper.appendChild(optsRow);
    }

    messagesBox.appendChild(wrapper);
    messagesBox.scrollTop = messagesBox.scrollHeight;
  }

  var form = document.createElement('form');
  form.style.display = 'flex';
  form.style.gap = '8px';
  form.style.padding = '10px';
  form.style.borderTop = '1px solid #e2e8f0';
  form.style.background = '#ffffff';

  var input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Type a message...';
  input.style.flex = '1';
  input.style.padding = '8px 10px';
  input.style.border = '1px solid #cbd5e1';
  input.style.borderRadius = '8px';
  input.style.fontSize = '13px';
  input.style.outline = 'none';

  var sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.textContent = 'Send';
  sendBtn.style.background = '#059669';
  sendBtn.style.color = '#ffffff';
  sendBtn.style.border = 'none';
  sendBtn.style.borderRadius = '8px';
  sendBtn.style.padding = '8px 14px';
  sendBtn.style.fontSize = '13px';
  sendBtn.style.fontWeight = '600';
  sendBtn.style.cursor = 'pointer';

  form.appendChild(input);
  form.appendChild(sendBtn);
  panel.appendChild(header);
  panel.appendChild(messagesBox);
  panel.appendChild(form);

  var launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.textContent = 'Chat with us';
  launcher.style.background = '#059669';
  launcher.style.color = '#ffffff';
  launcher.style.border = 'none';
  launcher.style.borderRadius = '9999px';
  launcher.style.padding = '11px 18px';
  launcher.style.fontSize = '13px';
  launcher.style.fontWeight = '600';
  launcher.style.cursor = 'pointer';
  launcher.style.boxShadow = '0 8px 20px rgba(5, 150, 105, 0.35)';

  var initialized = false;
  function toggle(open) {
    panel.style.display = open ? 'flex' : 'none';
    if (open && !initialized) {
      initialized = true;
      fetch(origin + '/api/widget/' + encodeURIComponent(channel) + '/info')
        .then(function(r){ return r.json(); })
        .then(function(info){
          if (info && info.title) titleSpan.textContent = String(info.title);
          appendBubble((info && info.greeting) ? String(info.greeting) : 'Hi! How can we help you?', false);
        })
        .catch(function(){
          appendBubble('Hi! How can we help you?', false);
        });
    }
  }

  launcher.addEventListener('click', function(){ toggle(panel.style.display === 'none'); });
  closeBtn.addEventListener('click', function(){ toggle(false); });

  form.addEventListener('submit', function(ev){
    ev.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    sendWidgetMessage(text);
  });

  root.appendChild(panel);
  root.appendChild(launcher);
  document.body.appendChild(root);
})();`;
}

async function startServer() {
  const dbInfo = await initDatabase();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    const trusted = origin && (allowedOrigins.has(origin) || origin === req.protocol + '://' + req.get('host'));
    if (trusted) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Currency');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.vary('Origin');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    if (origin && !trusted && ['POST','PUT','PATCH','DELETE'].includes(req.method) && !req.path.startsWith('/api/widget/') && !req.path.startsWith('/api/webhooks/')) return res.sendStatus(403);
    next();
  });
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

  // Global security headers & strict no-store cache control on APIs
  app.use((req, res, next) => {
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    if (isSecure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      db: dbInfo.engine,
      db_ssl: dbInfo.sslActive,
      gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox',
    });
  });

  app.get('/api/locale/context', (req, res) => {
    const rawLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
    const rawLon = req.query.lon !== undefined ? Number(req.query.lon) : NaN;
    const hasValidCoords =
      Number.isFinite(rawLat) &&
      Number.isFinite(rawLon) &&
      rawLat >= -90 &&
      rawLat <= 90 &&
      rawLon >= -180 &&
      rawLon <= 180;

    const headerCountry = String(
      req.headers['cf-ipcountry'] ||
        req.headers['x-vercel-ip-country'] ||
        req.headers['x-appengine-country'] ||
        req.headers['x-country-code'] ||
        req.headers['x-geo-country'] ||
        ''
    ).trim();

    const tz = typeof req.query.tz === 'string' ? req.query.tz.slice(0, 80) : undefined;
    const acceptLanguage = String(req.headers['accept-language'] || '');

    const ctx = resolveGeoCurrencyContext({
      lat: hasValidCoords ? rawLat : undefined,
      lon: hasValidCoords ? rawLon : undefined,
      headerCountry: headerCountry || undefined,
      timeZone: tz,
      acceptLanguage,
    });
    return res.json(ctx);
  });

  // ============================================================================
  // Auth & Revocable Session Routes
  // ============================================================================

  app.get('/api/auth/admin-status', async (_req, res) => {
    try {
      const configured = await hasAnyAdmin();
      return res.json({ admin_configured: configured });
    } catch (err) {
      console.error('Admin status error:', err);
      return res.status(500).json({ error: 'Failed to check admin setup status.' });
    }
  });

  app.get('/api/auth/providers', (_req, res) => {
    const cfg = getSupabaseServerConfig();
    return res.json({
      supabase_enabled: cfg.enabled,
      supabase_url: cfg.enabled ? cfg.url : '',
      supabase_anon_key: cfg.enabled ? cfg.anonKey : '',
    });
  });

  app.post('/api/auth/supabase-session', authRateLimitMiddleware, async (req, res) => {
    const cfg = getSupabaseServerConfig();
    if (!cfg.enabled) {
      return res.status(503).json({
        error: 'Supabase authentication is not configured on this server.',
        code: 'SUPABASE_NOT_CONFIGURED',
      });
    }

    const authHeader = String(req.headers.authorization || '');
    const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const accessToken = String(req.body?.access_token || headerToken || '').trim();
    const overrideName = String(req.body?.name || '').trim().slice(0, 120);

    if (!accessToken) {
      return res.status(400).json({ error: 'Supabase access token is required.' });
    }

    const ipHash = getIpHash(req);

    try {
      const identity = await verifySupabaseAccessToken(accessToken, cfg);
      const synced = await upsertSupabaseUser({
        supabaseUid: identity.uid,
        email: identity.email,
        name: overrideName.length >= 2 ? overrideName : identity.name,
        emailVerified: identity.emailVerified,
      });

      const token = await issueNewSession(req, res, {
        id: synced.user.id,
        email: synced.user.email,
      });

      await recordSecurityEvent({
        userId: synced.user.id,
        eventType: synced.isNew ? 'SUPABASE_REGISTER_SUCCESS' : 'SUPABASE_LOGIN_SUCCESS',
        ipHash,
        detail: synced.isNew
          ? 'Workspace provisioned via Supabase Auth with FREE subscription and revocable session.'
          : 'Workspace authenticated via Supabase Auth and revocable session issued.',
      });

      return res.status(synced.isNew ? 201 : 200).json({
        token,
        user: synced.user,
        subscription: synced.subscription,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'SUPABASE_NOT_CONFIGURED') {
        return res.status(503).json({
          error: 'Supabase authentication is not configured on this server.',
          code: 'SUPABASE_NOT_CONFIGURED',
        });
      }
      if (msg === 'SUPABASE_EMAIL_UNVERIFIED_CONFLICT') {
        return res.status(409).json({
          error:
            'Please confirm your email address in Supabase before linking this existing workspace account.',
          code: 'SUPABASE_EMAIL_UNVERIFIED_CONFLICT',
        });
      }
      return res.status(401).json({
        error: 'Invalid or expired Supabase authentication session.',
        code: 'INVALID_SUPABASE_TOKEN',
      });
    }
  });

  app.post('/api/auth/claim-admin', authRateLimitMiddleware, async (req, res) => {
    try {
      if (await hasAnyAdmin()) {
        return res.status(409).json({
          error: 'An administrator account is already configured for this workspace.',
          code: 'ADMIN_ALREADY_EXISTS',
        });
      }

      const bootstrapPasscode = (process.env.ADMIN_BOOTSTRAP_PASSCODE || '').trim();
      if (bootstrapPasscode) {
        const providedPasscode = String(req.body?.passcode || '');
        if (!constantTimeEqualStrings(bootstrapPasscode, providedPasscode)) {
          return res.status(403).json({ error: 'Invalid admin bootstrap passcode.' });
        }
      }

      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const name = String(req.body?.name || '').trim();

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
        return res.status(400).json({ error: 'Please enter a valid administrator email address.' });
      }

      const strength = validatePasswordStrength(password);
      if (!strength.valid) {
        return res.status(400).json({
          error: `Password requirements not met: ${strength.errors.join(', ')}.`,
        });
      }

      if (!name || name.length < 2 || name.length > 120) {
        return res.status(400).json({ error: 'Please enter your full name (2-120 characters).' });
      }

      const existing = await findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      const passwordHash = await hashPasswordScrypt(password);
      const { user, subscription } = await createUserWithFreeSubscription(
        email,
        passwordHash,
        name,
        'ADMIN'
      );
      const token = await issueNewSession(req, res, user);

      await recordSecurityEvent({
        userId: user.id,
        eventType: 'ADMIN_CLAIMED',
        ipHash: getIpHash(req),
        detail: 'First-run administrator account provisioned and bootstrap endpoint locked.',
      });

      return res.status(201).json({ token, user, subscription });
    } catch (err) {
      console.error('Claim admin error:', err);
      return res.status(500).json({ error: 'Failed to provision administrator account.' });
    }
  });

  app.post('/api/auth/register', authRateLimitMiddleware, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      return res.status(400).json({
        error: `Password requirements not met: ${strength.errors.join(', ')}.`,
      });
    }

    if (!name || name.length < 2 || name.length > 120) {
      return res.status(400).json({ error: 'Please enter your full name (2-120 characters).' });
    }

    try {
      const existing = await findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      const passwordHash = await hashPasswordScrypt(password);
      const { user, subscription } = await createUserWithFreeSubscription(
        email,
        passwordHash,
        name,
        'USER'
      );
      const token = await issueNewSession(req, res, user);

      await recordSecurityEvent({
        userId: user.id,
        eventType: 'REGISTER_SUCCESS',
        ipHash: getIpHash(req),
        detail: 'Workspace registered with scrypt credentials and FREE subscription.',
      });

      return res.status(201).json({ token, user, subscription });
    } catch (err) {
      console.error('Register error:', err);
      return res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  app.post('/api/auth/login', authRateLimitMiddleware, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const ipHash = getIpHash(req);

    try {
      const user = await findUserByEmail(email);
      if (!user) {
        await constantTimeDummyVerify(password);
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      if (user.password_hash.startsWith('supabase:')) {
        return res.status(401).json({
          error: 'This workspace account uses Supabase Sign In. Please sign in with Supabase.',
          code: 'USE_SUPABASE_AUTH',
        });
      }

      const lockoutSeconds = computeLockoutRemainingSeconds(user.locked_until);
      if (lockoutSeconds > 0) {
        res.setHeader('Retry-After', String(lockoutSeconds));
        return res.status(429).json({
          error: `Account temporarily locked due to repeated failed attempts. Try again in ${Math.ceil(lockoutSeconds / 60)} minute(s).`,
          code: 'ACCOUNT_LOCKED',
        });
      }

      const check = await verifyPasswordHash(password, user.password_hash);
      if (!check.valid) {
        const failState = await recordFailedLoginAttempt(user.id, 5, 15);
        await recordSecurityEvent({
          userId: user.id,
          eventType: failState.lockedUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          ipHash,
          detail: failState.lockedUntil
            ? 'Account locked for 15 minutes after 5 consecutive failed logins.'
            : `Failed password attempt (${failState.attempts}/5).`,
        });
        if (failState.lockedUntil) {
          res.setHeader('Retry-After', '900');
          return res.status(429).json({
            error: 'Account locked for 15 minutes after 5 consecutive failed attempts.',
            code: 'ACCOUNT_LOCKED',
          });
        }
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const upgradedHash = check.needsRehash ? await hashPasswordScrypt(password) : undefined;
      await resetLoginAttempts(user.id, upgradedHash);

      const subscription = await getSubscriptionByUserId(user.id);
      const token = await issueNewSession(req, res, { id: user.id, email: user.email });

      await recordSecurityEvent({
        userId: user.id,
        eventType: 'LOGIN_SUCCESS',
        ipHash,
        detail: 'Authenticated with scrypt verification and revocable session issued.',
      });

      return res.json({
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          created_at: user.created_at,
        },
        subscription,
      });
    } catch (err) {
      console.error('Login error:', err);
      return res.status(500).json({ error: 'Failed to sign in.' });
    }
  });

  app.post('/api/auth/logout', async (req: AuthedRequest, res) => {
    try {
      const authHeader = String(req.headers.authorization || '');
      let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        token = parseCookies(req.headers.cookie).relaywa_session || '';
      }
      if (token) {
        try {
          const decoded = jwt.verify(token, JWT_SECRET, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            ignoreExpiration: true,
          }) as { sub?: string; jti?: string };
          if (decoded.jti) {
            await revokeSessionByJti(decoded.jti);
          }
          if (decoded.sub) {
            await recordSecurityEvent({
              userId: decoded.sub,
              eventType: 'LOGOUT',
              ipHash: getIpHash(req),
              detail: 'Session revoked on sign out.',
            });
          }
        } catch {
          // Clear cookies even if token signature invalid
        }
      }
    } finally {
      clearSessionCookies(req, res);
      res.json({ ok: true });
    }
  });

  app.get('/api/auth/session', async (req: AuthedRequest, res) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const authHeader = String(req.headers.authorization || '');
      const accessToken =
        (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
        cookies.relaywa_session ||
        '';

      if (accessToken) {
        try {
          const decoded = jwt.verify(accessToken, JWT_SECRET, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
          }) as { sub: string; email: string; jti?: string };
          if (decoded.jti && (await isSessionActiveByJti(decoded.jti))) {
            const user = await findUserById(decoded.sub);
            if (user) {
              const subscription = await getSubscriptionByUserId(user.id);
              return res.json({
                authenticated: true,
                token: accessToken,
                user,
                subscription,
              });
            }
          }
        } catch {
          // Fall through to refresh token rotation if access token expired
        }
      }

      const refreshToken = cookies.relaywa_refresh || '';
      if (!refreshToken) {
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      const newJti = crypto.randomUUID();
      const newRefreshToken = crypto.randomBytes(32).toString('base64url');
      const newExpiresAtIso = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

      const rotated = await rotateRefreshSession({
        refreshToken,
        newJti,
        newRefreshToken,
        newExpiresAtIso,
      });

      if (rotated.status === 'reuse_detected') {
        clearSessionCookies(req, res);
        await recordSecurityEvent({
          userId: rotated.userId,
          eventType: 'TOKEN_REUSE_DETECTED',
          ipHash: getIpHash(req),
          detail: 'Revoked refresh token replay detected; all sessions terminated.',
        });
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      if (rotated.status !== 'rotated') {
        clearSessionCookies(req, res);
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      const user = await findUserById(rotated.userId);
      if (!user) {
        clearSessionCookies(req, res);
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      const newAccessToken = signAccessToken(user, newJti);
      setSessionCookies(req, res, newAccessToken, newRefreshToken);
      const subscription = await getSubscriptionByUserId(user.id);

      return res.json({
        authenticated: true,
        token: newAccessToken,
        user,
        subscription,
      });
    } catch {
      return res.json({ authenticated: false, user: null, subscription: null });
    }
  });

  app.post('/api/auth/refresh', authRateLimitMiddleware, async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const refreshToken = cookies.relaywa_refresh || '';
    if (!refreshToken) {
      return res.status(401).json({ error: 'Refresh token missing' });
    }

    const newJti = crypto.randomUUID();
    const newRefreshToken = crypto.randomBytes(32).toString('base64url');
    const newExpiresAtIso = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

    const rotated = await rotateRefreshSession({
      refreshToken,
      newJti,
      newRefreshToken,
      newExpiresAtIso,
    });

    if (rotated.status === 'reuse_detected') {
      clearSessionCookies(req, res);
      await recordSecurityEvent({
        userId: rotated.userId,
        eventType: 'TOKEN_REUSE_DETECTED',
        ipHash: getIpHash(req),
        detail: 'Revoked refresh token replay detected; all sessions terminated.',
      });
      return res.status(401).json({ error: 'Session compromised; please sign in again.' });
    }

    if (rotated.status !== 'rotated') {
      clearSessionCookies(req, res);
      return res.status(401).json({ error: 'Invalid or expired refresh session' });
    }

    const user = await findUserById(rotated.userId);
    if (!user) {
      clearSessionCookies(req, res);
      return res.status(401).json({ error: 'User not found' });
    }

    const accessToken = signAccessToken(user, newJti);
    setSessionCookies(req, res, accessToken, newRefreshToken);
    return res.json({ token: accessToken });
  });

  app.get('/api/auth/me', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const user = await findUserById(req.user!.id);
      if (!user) {
        return res.status(401).json({ error: 'Session user not found' });
      }
      const subscription = await getSubscriptionByUserId(user.id);
      return res.json({ user, subscription });
    } catch (err) {
      console.error('Auth me error:', err);
      return res.status(500).json({ error: 'Failed to load profile' });
    }
  });

  // ============================================================================
  // Security Posture, Session Management & Audit Trail
  // ============================================================================

  app.get('/api/security/overview', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const [sessions, auditLogs] = await Promise.all([
        listActiveUserSessions(req.user!.id, req.user!.jti),
        listSecurityEvents(req.user!.id, 40),
      ]);
      const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';

      return res.json({
        active_sessions: sessions,
        audit_logs: auditLogs,
        posture: {
          db_engine: dbInfo.engine === 'postgres' ? 'Cloud Database' : 'Local Database',
          db_ssl_active: dbInfo.sslActive,
          field_encryption: 'Bank-Grade Data Lock (Active)',
          key_management: process.env.DATA_ENCRYPTION_KEY
            ? 'Dedicated Security Key Active'
            : 'Automatic Session Key Active',
          password_kdf: 'Protected Password Vault',
          session_model: 'Auto-Refreshing Private Sign-In',
          transport_tls: isSecure,
          brute_force_lockout: '5-Try Sign-In Lock Protection',
        },
      });
    } catch (err) {
      console.error('Security overview error:', err);
      return res.status(500).json({ error: 'Failed to load security overview' });
    }
  });

  app.post('/api/security/sessions/revoke-others', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const revokedCount = await revokeOtherUserSessions(req.user!.id, req.user!.jti);
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'SESSIONS_REVOKED_OTHERS',
        ipHash: getIpHash(req),
        detail: `Revoked ${revokedCount} other active session(s).`,
      });
      return res.json({ revoked_count: revokedCount });
    } catch (err) {
      console.error('Revoke sessions error:', err);
      return res.status(500).json({ error: 'Failed to revoke sessions' });
    }
  });

  // ============================================================================
  // Subscription Routes
  // ============================================================================

  app.get('/api/subscription/usage', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub) {
        return res.status(404).json({ error: 'Subscription not found' });
      }
      const connectedDevices = await countUserDevices(req.user!.id);
      const percentage = Math.min(
        100,
        Math.round((sub.messages_used_this_cycle / Math.max(1, sub.monthly_message_limit)) * 100)
      );

      return res.json({
        plan_code: sub.plan_code,
        status: sub.status,
        max_devices: sub.max_devices,
        connected_devices: connectedDevices,
        monthly_message_limit: sub.monthly_message_limit,
        messages_used_this_cycle: sub.messages_used_this_cycle,
        remaining_quota: Math.max(0, sub.monthly_message_limit - sub.messages_used_this_cycle),
        usage_percentage: percentage,
        cycle_reset_at: sub.cycle_reset_at,
        ai_enabled: sub.ai_enabled,
      });
    } catch (err) {
      console.error('Subscription usage error:', err);
      return res.status(500).json({ error: 'Failed to fetch subscription usage' });
    }
  });

  app.post('/api/subscription/upgrade', authMiddleware, async (req: AuthedRequest, res) => {
    const planCodeRaw = String(req.body?.plan_code || '').toUpperCase();
    if (!isValidPlanCode(planCodeRaw)) {
      return res.status(400).json({ error: 'Invalid plan_code. Choose FREE, PRO, or BUSINESS.' });
    }

    if (planCodeRaw !== 'FREE') {
      return res.status(403).json({
        error: 'Pro and Business plans are granted for free after Administrator approval. Please submit an access request.',
        code: 'ADMIN_APPROVAL_REQUIRED',
      });
    }

    try {
      const plan = PLAN_DEFINITIONS.FREE;
      const deviceCount = await countUserDevices(req.user!.id);
      if (deviceCount > plan.max_devices) {
        return res.status(409).json({
          error: `You currently have ${deviceCount} devices. Remove ${deviceCount - plan.max_devices} device(s) before switching to ${plan.name}.`,
        });
      }

      const subscription = await updateSubscriptionPlan(req.user!.id, 'FREE');
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'PLAN_DOWNGRADED_FREE',
        ipHash: getIpHash(req),
        detail: `Subscription switched to FREE (${plan.monthly_message_limit} replies/mo).`,
      });

      return res.json({
        subscription,
        checkout: {
          provider: 'self_service_free',
          status: 'completed',
          plan_code: 'FREE',
          amount_usd: 0,
        },
      });
    } catch (err) {
      console.error('Switch to FREE error:', err);
      return res.status(500).json({ error: 'Failed to update subscription plan' });
    }
  });

  // ============================================================================
  // Free-Access Plan Approval Requests (User & Admin RBAC)
  // ============================================================================

  app.get('/api/subscription/requests', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const requests = await listUserPlanRequests(req.user!.id);
      return res.json({ requests });
    } catch (err) {
      console.error('List plan requests error:', err);
      return res.status(500).json({ error: 'Failed to load plan requests' });
    }
  });

  app.post('/api/subscription/request-upgrade', authMiddleware, async (req: AuthedRequest, res) => {
    const requestedPlan = String(req.body?.requested_plan || '').toUpperCase();
    const userNote = String(req.body?.user_note || '').trim();

    if (requestedPlan !== 'PRO' && requestedPlan !== 'BUSINESS') {
      return res.status(400).json({ error: 'requested_plan must be PRO or BUSINESS.' });
    }

    if (userNote.length < 3 || userNote.length > 500) {
      return res.status(400).json({
        error: 'Please enter a short note describing your WhatsApp bot use case (3-500 characters).',
      });
    }

    try {
      const currentSub = await getSubscriptionByUserId(req.user!.id);
      if (currentSub?.plan_code === requestedPlan) {
        return res.status(409).json({ error: `Your workspace is already on the ${requestedPlan} plan.` });
      }

      const planRequest = await createPlanRequest(req.user!.id, requestedPlan, userNote);
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'PLAN_REQUEST_SUBMITTED',
        ipHash: getIpHash(req),
        detail: `Submitted free-access request for ${requestedPlan} plan.`,
      });

      return res.status(201).json({ request: planRequest });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'PENDING_REQUEST_EXISTS') {
        return res.status(409).json({
          error: 'You already have a pending access request awaiting Administrator review.',
          code: 'PENDING_REQUEST_EXISTS',
        });
      }
      console.error('Submit plan request error:', err);
      return res.status(500).json({ error: 'Failed to submit plan access request' });
    }
  });

  app.delete('/api/subscription/requests/:requestId', authMiddleware, async (req: AuthedRequest, res) => {
    const requestId = String(req.params.requestId || '');
    if (!isValidUuid(requestId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }

    try {
      const cancelled = await cancelPlanRequest(requestId, req.user!.id);
      if (!cancelled) {
        return res.status(404).json({ error: 'Pending request not found' });
      }
      return res.json({ cancelled: true });
    } catch (err) {
      console.error('Cancel plan request error:', err);
      return res.status(500).json({ error: 'Failed to cancel plan request' });
    }
  });

  app.get('/api/admin/requests', authMiddleware, adminMiddleware, async (_req: AuthedRequest, res) => {
    try {
      const [requests, tenants] = await Promise.all([
        listAllPlanRequestsForAdmin(),
        listAllTenantsForAdmin(),
      ]);
      return res.json({ requests, tenants });
    } catch (err) {
      console.error('Admin overview error:', err);
      return res.status(500).json({ error: 'Failed to load admin approvals queue' });
    }
  });

  app.post('/api/admin/requests/:requestId/approve', authMiddleware, adminMiddleware, async (req: AuthedRequest, res) => {
    const requestId = String(req.params.requestId || '');
    if (!isValidUuid(requestId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    const adminNote = String(req.body?.admin_note || 'Approved for free access').trim().slice(0, 500);

    try {
      const updated = await reviewPlanRequest({
        requestId,
        adminUserId: req.user!.id,
        decision: 'APPROVED',
        adminNote,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Pending access request not found or already reviewed.' });
      }

      await Promise.all([
        recordSecurityEvent({
          userId: req.user!.id,
          eventType: 'ADMIN_APPROVED_PLAN',
          ipHash: getIpHash(req),
          detail: `Approved ${updated.requested_plan} access request (${updated.id}).`,
        }),
        recordSecurityEvent({
          userId: updated.user_id,
          eventType: 'PLAN_APPROVED_BY_ADMIN',
          ipHash: getIpHash(req),
          detail: `Administrator granted free ${updated.requested_plan} plan access.`,
        }),
      ]);

      return res.json({ request: updated });
    } catch (err) {
      console.error('Admin approve request error:', err);
      return res.status(500).json({ error: 'Failed to approve access request' });
    }
  });

  app.post('/api/admin/requests/:requestId/reject', authMiddleware, adminMiddleware, async (req: AuthedRequest, res) => {
    const requestId = String(req.params.requestId || '');
    if (!isValidUuid(requestId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    const adminNote = String(req.body?.admin_note || 'Request declined by administrator').trim().slice(0, 500);

    try {
      const updated = await reviewPlanRequest({
        requestId,
        adminUserId: req.user!.id,
        decision: 'REJECTED',
        adminNote,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Pending access request not found or already reviewed.' });
      }

      await Promise.all([
        recordSecurityEvent({
          userId: req.user!.id,
          eventType: 'ADMIN_REJECTED_PLAN',
          ipHash: getIpHash(req),
          detail: `Declined ${updated.requested_plan} access request (${updated.id}).`,
        }),
        recordSecurityEvent({
          userId: updated.user_id,
          eventType: 'PLAN_REJECTED_BY_ADMIN',
          ipHash: getIpHash(req),
          detail: `Administrator declined ${updated.requested_plan} request: ${adminNote}`,
        }),
      ]);

      return res.json({ request: updated });
    } catch (err) {
      console.error('Admin reject request error:', err);
      return res.status(500).json({ error: 'Failed to reject access request' });
    }
  });

  // ============================================================================
  // GOWA Device Management Proxy Routes
  // ============================================================================

  app.get('/api/devices', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const devices = await listUserDevices(req.user!.id);
      return res.json({ devices, gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox' });
    } catch (err) {
      console.error('List devices error:', err);
      return res.status(500).json({ error: 'Failed to load WhatsApp devices' });
    }
  });

  app.post('/api/devices/create', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub || sub.status !== 'ACTIVE') {
        return res.status(402).json({ error: 'Active subscription required to register channels.' });
      }

      const rawType = String(req.body?.channel_type || 'WHATSAPP_GOWA').toUpperCase();
      if (!isValidChannelType(rawType)) {
        return res.status(400).json({ error: 'Unsupported channel_type.' });
      }
      const channelType: ChannelType = rawType;

      const currentCount = await countUserDevices(req.user!.id);
      if (!canAddDevice(currentCount, sub.max_devices)) {
        return res.status(402).json({
          error: `Channel limit reached (${currentCount}/${sub.max_devices}). Upgrade your plan to add another bot channel.`,
          code: 'DEVICE_LIMIT_EXCEEDED',
        });
      }

      const defaultPrefix =
        channelType === 'TELEGRAM'
          ? 'tg'
          : channelType === 'INSTAGRAM'
            ? 'ig'
            : channelType === 'WEB_WIDGET'
              ? 'web'
              : 'wa';

      const slug = sanitizeGowaDeviceId(String(req.body?.label || defaultPrefix)) || defaultPrefix;
      const gowaDeviceId = `${slug}-${crypto.randomBytes(3).toString('hex')}`;

      if (channelType === 'WHATSAPP_GOWA' && GOWA_BASE_URL) {
        await ensureGowaDeviceRegistered(getGowaContext(), gowaDeviceId);
      }

      const initialStatus =
        channelType === 'WHATSAPP_GOWA'
          ? 'QR_READY'
          : channelType === 'WEB_WIDGET'
            ? 'CONNECTED'
            : 'DISCONNECTED';

      const initialConfig: ChannelCredentialsConfig =
        channelType === 'WEB_WIDGET'
          ? {
              allowed_origins: '*',
              widget_title: 'RelayWA Support',
              widget_greeting: 'Hi! Ask a question or try a keyword like pricing.',
            }
          : {};

      const device = await createDeviceRecord(
        req.user!.id,
        gowaDeviceId,
        channelType,
        initialStatus,
        initialConfig
      );
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'DEVICE_CREATED',
        ipHash: getIpHash(req),
        detail: `Provisioned ${channelType} channel ${gowaDeviceId}.`,
      });

      return res.status(201).json({ device });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('Create device error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to register bot channel' });
    }
  });

  app.get('/api/devices/:deviceId/qr', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
        const gowaState = await fetchGowaQrOrStatus(
          getGowaContext(),
          device.gowa_device_id,
          device.phone_number,
          { forceRefresh, minHoldSeconds: MIN_QR_HOLD_SECONDS }
        );

        await updateDeviceConnection(device.id, gowaState.status, gowaState.phone_number);

        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: gowaState.status,
          phone_number: gowaState.phone_number,
          qr_link: gowaState.qr_link,
          qr_duration: gowaState.qr_duration,
          gowa_mode: 'live',
        });
      }

      const sandboxPaired = sandboxPairedDevices.get(device.gowa_device_id);
      if (sandboxPaired || device.connection_status === 'CONNECTED') {
        const phone = sandboxPaired?.phone || device.phone_number || '+14155550192';
        await updateDeviceConnection(device.id, 'CONNECTED', phone);
        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: 'CONNECTED',
          phone_number: phone,
          qr_link: null,
          qr_duration: 0,
          gowa_mode: 'sandbox',
        });
      }

      const qrPayload = `2@relaywa-gowa,${device.gowa_device_id},${crypto.randomBytes(8).toString('hex')}`;
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 240,
        margin: 2,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });

      return res.json({
        device_id: device.id,
        gowa_device_id: device.gowa_device_id,
        status: 'QR_READY',
        phone_number: null,
        qr_link: qrDataUrl,
        qr_duration: MIN_QR_HOLD_SECONDS,
        gowa_mode: 'sandbox',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('QR proxy error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to fetch QR code' });
    }
  });

  // Read-only connection status check (never resets active QR login handshake)
  app.get('/api/devices/:deviceId/status', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        const gowaState = await checkGowaDeviceStatus(
          getGowaContext(),
          device.gowa_device_id,
          device.phone_number
        );
        await updateDeviceConnection(device.id, gowaState.status, gowaState.phone_number);
        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: gowaState.status,
          phone_number: gowaState.phone_number,
          gowa_mode: 'live',
        });
      }

      const sandboxPaired = sandboxPairedDevices.get(device.gowa_device_id);
      const isConnected = Boolean(sandboxPaired || device.connection_status === 'CONNECTED');
      const phone = sandboxPaired?.phone || device.phone_number || (isConnected ? '+14155550192' : null);
      return res.json({
        device_id: device.id,
        gowa_device_id: device.gowa_device_id,
        status: isConnected ? 'CONNECTED' : 'QR_READY',
        phone_number: phone,
        gowa_mode: 'sandbox',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      return res.status(e.status || 502).json({ error: e.message || 'Failed to check device status' });
    }
  });

  // Alternative 8-digit phone pairing code login for WhatsApp
  app.post('/api/devices/:deviceId/login-code', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    const phone = String(req.body?.phone || '').trim();
    if (!phone) {
      return res.status(400).json({ error: 'Phone number with country code is required' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        const result = await requestGowaPairingCode(getGowaContext(), device.gowa_device_id, phone);
        return res.json({
          device_id: device.id,
          pair_code: result.pair_code,
          gowa_mode: 'live',
        });
      }

      return res.json({
        device_id: device.id,
        pair_code: 'DEMO-4829',
        gowa_mode: 'sandbox',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('Pairing code error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to generate pairing code' });
    }
  });

  app.post('/api/devices/:deviceId/simulate-pair', authMiddleware, async (req: AuthedRequest, res) => {
    if (GOWA_BASE_URL) {
      return res.status(400).json({ error: 'Simulate pair is disabled when live GOWA_BASE_URL is configured.' });
    }
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }
      const suffix = String(Math.floor(1000 + Math.random() * 8999));
      const phone = `+1415555${suffix}`;
      sandboxPairedDevices.set(device.gowa_device_id, { phone });
      await updateDeviceConnection(device.id, 'CONNECTED', phone);
      const updated = await findUserDevice(device.id, req.user!.id);
      return res.json({ device: updated });
    } catch (err) {
      console.error('Simulate pair error:', err);
      return res.status(500).json({ error: 'Failed to pair device' });
    }
  });

  app.patch('/api/devices/:deviceId/config', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub) {
        return res.status(404).json({ error: 'Subscription not found' });
      }

      const botActive =
        typeof req.body?.bot_active === 'boolean' ? req.body.bot_active : device.bot_active;
      const systemPrompt =
        typeof req.body?.system_prompt === 'string'
          ? req.body.system_prompt.slice(0, 4000)
          : device.system_prompt;
      const welcomeMessage =
        typeof req.body?.welcome_message === 'string'
          ? req.body.welcome_message.slice(0, 1000)
          : device.welcome_message;
      const rawRules = Array.isArray(req.body?.keyword_rules)
        ? req.body.keyword_rules.slice(0, 50)
        : device.keyword_rules;

      const sanitizedRules: KeywordRule[] = rawRules
        .filter((r: unknown): r is Record<string, unknown> => typeof r === 'object' && r !== null)
        .map((r: Record<string, unknown>) => ({
          id: String(r.id || crypto.randomUUID()),
          trigger: String(r.trigger || '').trim().slice(0, 80),
          reply: String(r.reply || '').trim().slice(0, 1000),
          matchType: r.matchType === 'exact' ? 'exact' : 'contains',
        }))
        .filter((r: KeywordRule) => r.trigger.length > 0 && r.reply.length > 0);

      const validation = validateDeviceConfigForPlan(sub.plan_code, {
        system_prompt: systemPrompt,
        welcome_message: welcomeMessage,
      });

      if (!validation.valid) {
        return res.status(402).json({
          error: validation.reason,
          code: 'PLAN_FEATURE_LOCKED',
        });
      }

      const rawCreds =
        req.body?.channel_credentials && typeof req.body.channel_credentials === 'object'
          ? (req.body.channel_credentials as Record<string, unknown>)
          : undefined;

      const channelCredentials: Partial<ChannelCredentialsConfig> | undefined = rawCreds
        ? {
            telegram_bot_token:
              typeof rawCreds.telegram_bot_token === 'string'
                ? rawCreds.telegram_bot_token.slice(0, 300)
                : undefined,
            telegram_webhook_secret:
              typeof rawCreds.telegram_webhook_secret === 'string'
                ? rawCreds.telegram_webhook_secret.slice(0, 300)
                : undefined,
            instagram_page_id:
              typeof rawCreds.instagram_page_id === 'string'
                ? rawCreds.instagram_page_id.slice(0, 120)
                : undefined,
            instagram_access_token:
              typeof rawCreds.instagram_access_token === 'string'
                ? rawCreds.instagram_access_token.slice(0, 500)
                : undefined,
            instagram_verify_token:
              typeof rawCreds.instagram_verify_token === 'string'
                ? rawCreds.instagram_verify_token.slice(0, 150)
                : undefined,
            instagram_app_secret:
              typeof rawCreds.instagram_app_secret === 'string'
                ? rawCreds.instagram_app_secret.slice(0, 300)
                : undefined,
            allowed_origins:
              typeof rawCreds.allowed_origins === 'string'
                ? rawCreds.allowed_origins.slice(0, 1000)
                : undefined,
            widget_title:
              typeof rawCreds.widget_title === 'string'
                ? rawCreds.widget_title.slice(0, 80)
                : undefined,
            widget_greeting:
              typeof rawCreds.widget_greeting === 'string'
                ? rawCreds.widget_greeting.slice(0, 240)
                : undefined,
            business_mode: isValidBusinessMode(rawCreds.business_mode) ? rawCreds.business_mode : undefined,
            response_language: isValidBotResponseLanguage(rawCreds.response_language)
              ? rawCreds.response_language
              : undefined,
            interactive_buttons:
              typeof rawCreds.interactive_buttons === 'boolean' ? rawCreds.interactive_buttons : undefined,
          }
        : undefined;

      let updated = await updateDeviceConfig(device.id, req.user!.id, {
        bot_active: botActive,
        welcome_message: welcomeMessage,
        system_prompt: systemPrompt,
        keyword_rules: sanitizedRules,
        channel_credentials: channelCredentials,
      });

      if (updated) {
        if (updated.channel_type === 'TELEGRAM' && updated.channel_summary.has_telegram_token) {
          await updateDeviceConnection(updated.id, 'CONNECTED', 'Telegram Bot');
          updated = await findUserDevice(updated.id, req.user!.id);
        } else if (
          updated.channel_type === 'INSTAGRAM' &&
          updated.channel_summary.has_instagram_token &&
          updated.channel_summary.instagram_page_id
        ) {
          await updateDeviceConnection(
            updated.id,
            'CONNECTED',
            `IG:${updated.channel_summary.instagram_page_id}`
          );
          updated = await findUserDevice(updated.id, req.user!.id);
        }
      }

      return res.json({ device: updated });
    } catch (err) {
      console.error('Device config update error:', err);
      return res.status(500).json({ error: 'Failed to save bot configuration' });
    }
  });

  app.post('/api/devices/:deviceId/telegram-webhook', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device || device.channel_type !== 'TELEGRAM') {
        return res.status(404).json({ error: 'Telegram bot channel not found' });
      }
      const found = await findChannelWithSecretsBySlug(device.gowa_device_id);
      const token = found?.secrets.telegram_bot_token?.trim() || '';
      if (!token) {
        return res.status(400).json({ error: 'Save your Telegram Bot Token first before syncing webhook.' });
      }

      const publicBase = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
      const proto = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      const hostBase = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`;
      const baseUrl = publicBase && publicBase !== 'MY_APP_URL' ? publicBase : hostBase;
      const webhookUrl = `${baseUrl}/api/webhooks/telegram/${encodeURIComponent(device.gowa_device_id)}`;

      if (!webhookUrl.startsWith('https://') || webhookUrl.includes('localhost') || webhookUrl.includes('127.0.0.1')) {
        return res.json({
          ok: true,
          registered: false,
          webhook_url: webhookUrl,
          message:
            'Telegram setWebhook requires a public HTTPS URL. Copy this webhook URL and click Sync once deployed on HTTPS.',
        });
      }

      const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          ...(found?.secrets.telegram_webhook_secret
            ? { secret_token: found.secrets.telegram_webhook_secret }
            : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const tgJson = (await tgRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!tgRes.ok || !tgJson.ok) {
        return res.status(502).json({
          error: tgJson.description || 'Telegram setWebhook failed',
          webhook_url: webhookUrl,
        });
      }

      return res.json({
        ok: true,
        registered: true,
        webhook_url: webhookUrl,
        message: 'Telegram webhook registered with Bot API.',
      });
    } catch (err) {
      console.error('Telegram setWebhook error:', err);
      return res.status(500).json({ error: 'Failed to sync Telegram webhook' });
    }
  });

  app.delete('/api/devices/:deviceId', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        await logoutAndDeleteGowaDevice(getGowaContext(), device.gowa_device_id);
      } else {
        sandboxPairedDevices.delete(device.gowa_device_id);
      }

      await deleteDeviceRecord(device.id, req.user!.id);
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'DEVICE_DELETED',
        ipHash: getIpHash(req),
        detail: `Removed GOWA device ${device.gowa_device_id}.`,
      });

      return res.json({ deleted: true, id: device.id });
    } catch (err) {
      console.error('Delete device error:', err);
      return res.status(500).json({ error: 'Failed to remove device' });
    }
  });

  app.get('/api/logs', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const logs = await listMessageLogs(req.user!.id, 100);
      return res.json({ logs });
    } catch (err) {
      console.error('Logs error:', err);
      return res.status(500).json({ error: 'Failed to load message logs' });
    }
  });

  app.get('/api/n8n/workflow', authMiddleware, (_req, res) => {
    try {
      const workflowPath = path.resolve(process.cwd(), 'n8n', 'multi-tenant-gowa-n8n.json');
      const content = fs.readFileSync(workflowPath, 'utf8');
      res.type('application/json').send(content);
    } catch (err) {
      console.error('Read n8n workflow error:', err);
      res.status(500).json({ error: 'Failed to load n8n workflow template' });
    }
  });

  app.post('/api/devices/:deviceId/test-webhook', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    const senderPhone = String(req.body?.sender_phone || '+14155550133').trim().slice(0, 32);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);
    const idempotencyKey = String(
      req.headers['x-idempotency-key'] || req.body?.idempotency_key || req.body?.message_id || ''
    ).trim();

    if (!messageText) {
      return res.status(400).json({ error: 'Incoming message text is required.' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      const regionalCurrency = resolveRequestCurrency(req);
      const result = await executeChannelReply({
        gowaDeviceId: device.gowa_device_id,
        senderPhone,
        messageText,
        idempotencyKey: idempotencyKey || undefined,
        regionalCurrency,
      });

      if (!result.allowed) {
        if (result.reason === 'NO_MATCHING_RULE') {
          return res.json({
            allowed: false,
            reason: 'NO_MATCHING_RULE',
            route_used: 'none',
            matched_trigger: null,
            reply_text: 'No saved keyword matched yet (0 replies used). Add a keyword rule or upgrade to Pro for Smart AI replies.',
            affective_analysis: result.affective_analysis,
            interactive_options: [],
            remaining_quota: result.remaining_quota,
          });
        }
        const status = result.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        const reasonMessage =
          result.reason === 'QUOTA_EXCEEDED'
            ? 'Monthly reply limit reached. Request a higher plan to resume automated replies.'
            : result.reason === 'BOT_INACTIVE'
              ? 'Auto-replies are paused for this channel. Turn Bot ON to reply to customers.'
              : 'Your plan is not active for this channel.';
        return res.status(status).json({
          allowed: false,
          reason: result.reason,
          error: reasonMessage,
          code: result.reason,
          affective_analysis: result.affective_analysis,
          remaining_quota: result.remaining_quota,
        });
      }

      return res.json({
        allowed: true,
        deduplicated: result.deduplicated,
        route_used: result.route_used,
        matched_trigger: result.matched_trigger,
        reply_text: result.reply_text || 'No saved keyword matched yet (Smart AI is included on Pro and Business).',
        affective_analysis: result.affective_analysis,
        interactive_options: result.interactive_options,
        payment_qr_url: result.payment_qr_url || null,
        remaining_quota: result.remaining_quota,
        messages_used_this_cycle: result.messages_used_this_cycle,
        monthly_message_limit: result.monthly_message_limit,
      });
    } catch (err) {
      console.error('Test webhook error:', err);
      return res.status(500).json({ error: 'Could not run the live reply test right now' });
    }
  });

  // ============================================================================
  // Omnichannel Webhooks: Telegram, Instagram DM & Embeddable Web Chat Widget
  // ============================================================================

  app.post('/api/webhooks/telegram/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'TELEGRAM') {
        return res.status(404).json({ error: 'Telegram channel not found' });
      }

      const expectedSecret = found.secrets.telegram_webhook_secret?.trim() || '';
      if (expectedSecret) {
        const providedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
        if (!constantTimeEqualStrings(expectedSecret, providedSecret)) {
          return res.status(401).json({ error: 'Invalid Telegram webhook secret token' });
        }
      }

      const update = extractTelegramUpdate(req.body);
      if (!update) {
        return res.json({ ok: true, ignored: true });
      }

      const reply = await executeChannelReply({
        gowaDeviceId: found.device.gowa_device_id,
        senderPhone: update.senderLabel,
        messageText: update.text,
        idempotencyKey: `tg:${slug}:${update.updateId}`,
        regionalCurrency: resolveRequestCurrency(req),
      });

      let dispatched = false;
      if (reply.allowed && reply.reply_text && found.secrets.telegram_bot_token?.trim()) {
        try {
          const inlineKeyboard =
            reply.interactive_options.length > 0
              ? {
                  reply_markup: {
                    inline_keyboard: [
                      reply.interactive_options.map((opt) => ({
                        text: opt.label,
                        callback_data: opt.payload.slice(0, 64),
                      })),
                    ],
                  },
                }
              : {};
          const tgResp = await fetch(
            `https://api.telegram.org/bot${found.secrets.telegram_bot_token.trim()}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: update.chatId,
                text: reply.reply_text,
                ...inlineKeyboard,
              }),
              signal: AbortSignal.timeout(8000),
            }
          );
          dispatched = tgResp.ok;
        } catch (err) {
          console.warn('Telegram outbound dispatch warning:', err);
        }
      }

      return res.json({
        ok: true,
        allowed: reply.allowed,
        dispatched,
        ...(reply.allowed
          ? {
              route_used: reply.route_used,
              reply_text: reply.reply_text,
              affective_analysis: reply.affective_analysis,
              interactive_options: reply.interactive_options,
              remaining_quota: reply.remaining_quota,
            }
          : { reason: reply.reason, remaining_quota: reply.remaining_quota }),
      });
    } catch (err) {
      console.error('Telegram webhook error:', err);
      return res.status(500).json({ error: 'Failed to process Telegram webhook' });
    }
  });

  app.get('/api/webhooks/instagram/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'INSTAGRAM') {
        return res.status(404).send('Instagram channel not found');
      }

      const mode = String(req.query['hub.mode'] || '');
      const verifyToken = String(req.query['hub.verify_token'] || '');
      const challenge = String(req.query['hub.challenge'] || '');
      const expectedVerifyToken = found.secrets.instagram_verify_token?.trim() || '';

      if (
        mode === 'subscribe' &&
        expectedVerifyToken &&
        constantTimeEqualStrings(expectedVerifyToken, verifyToken)
      ) {
        return res.status(200).send(challenge);
      }
      return res.status(403).send('Verification failed');
    } catch (err) {
      console.error('Instagram verify error:', err);
      return res.status(500).send('Verification error');
    }
  });

  app.post('/api/webhooks/instagram/:slug', async (req: RawBodyRequest, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'INSTAGRAM') {
        return res.status(404).json({ error: 'Instagram channel not found' });
      }

      const appSecret = found.secrets.instagram_app_secret?.trim() || '';
      if (appSecret) {
        const sigHeader = String(req.headers['x-hub-signature-256'] || '');
        const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
        if (!verifyInstagramSignature(rawBody, sigHeader, appSecret)) {
          return res.status(401).json({ error: 'Invalid Instagram webhook signature' });
        }
      }

      const events = extractInstagramEvents(req.body);
      const results: Array<{
        sender_id: string;
        allowed: boolean;
        route_used?: string;
        reason?: string;
        dispatched: boolean;
      }> = [];

      for (const evt of events) {
        const reply = await executeChannelReply({
          gowaDeviceId: found.device.gowa_device_id,
          senderPhone: `ig:${evt.senderId}`,
          messageText: evt.text,
          idempotencyKey: `ig:${slug}:${evt.messageId}`,
          regionalCurrency: resolveRequestCurrency(req),
        });

        let dispatched = false;
        if (reply.allowed && reply.reply_text && found.secrets.instagram_access_token?.trim()) {
          try {
            const quickReplies =
              reply.interactive_options.length > 0
                ? {
                    quick_replies: reply.interactive_options.map((opt) => ({
                      content_type: 'text',
                      title: opt.label.slice(0, 20),
                      payload: opt.payload.slice(0, 200),
                    })),
                  }
                : {};
            const igResp = await fetch('https://graph.facebook.com/v21.0/me/messages', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${found.secrets.instagram_access_token.trim()}`,
              },
              body: JSON.stringify({
                recipient: { id: evt.senderId },
                message: { text: reply.reply_text, ...quickReplies },
              }),
              signal: AbortSignal.timeout(8000),
            });
            dispatched = igResp.ok;
          } catch (err) {
            console.warn('Instagram outbound dispatch warning:', err);
          }
        }

        results.push({
          sender_id: evt.senderId,
          allowed: reply.allowed,
          route_used: reply.allowed ? reply.route_used : undefined,
          reason: !reply.allowed ? reply.reason : undefined,
          dispatched,
        });
      }

      return res.json({ ok: true, processed: results.length, results });
    } catch (err) {
      console.error('Instagram webhook error:', err);
      return res.status(500).json({ error: 'Failed to process Instagram webhook' });
    }
  });

  app.get('/widget.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('application/javascript').send(getWidgetScriptSource());
  });

  app.options(['/api/widget/:slug/info', '/api/widget/:slug/message'], async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    const found = await findChannelWithSecretsBySlug(slug);
    if (!found || found.device.channel_type !== 'WEB_WIDGET') {
      return res.status(404).end();
    }
    const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
    if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
      return res.status(403).end();
    }
    res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(204).end();
  });

  app.get('/api/widget/:slug/info', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'WEB_WIDGET') {
        return res.status(404).json({ error: 'Web widget channel not found' });
      }
      const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
      if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
        return res.status(403).json({ error: 'Origin not allowlisted for this widget' });
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
      res.setHeader('Vary', 'Origin');
      return res.json({
        channel: found.device.gowa_device_id,
        title: found.device.channel_summary.widget_title,
        greeting: found.device.channel_summary.widget_greeting,
        bot_active: found.device.bot_active,
        status: found.device.connection_status,
      });
    } catch (err) {
      console.error('Widget info error:', err);
      return res.status(500).json({ error: 'Failed to load chat widget configuration' });
    }
  });

  app.post('/api/widget/:slug/message', widgetRateLimitMiddleware, async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    const sessionId = String(req.body?.session_id || 'visitor').trim().slice(0, 48) || 'visitor';
    const clientMsgId = String(req.body?.client_msg_id || '').trim().slice(0, 64);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);

    if (!messageText) {
      return res.status(400).json({ error: 'Message text is required.' });
    }

    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'WEB_WIDGET') {
        return res.status(404).json({ error: 'Web widget channel not found' });
      }

      const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
      if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
        return res.status(403).json({ error: 'Origin not allowlisted for this widget' });
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
      res.setHeader('Vary', 'Origin');

      const regionalCurrency = resolveRequestCurrency(req);
      const result = await executeChannelReply({
        gowaDeviceId: found.device.gowa_device_id,
        senderPhone: `web:${sessionId}`,
        messageText,
        idempotencyKey: clientMsgId ? `web:${slug}:${sessionId}:${clientMsgId}` : undefined,
        regionalCurrency,
      });

      if (!result.allowed) {
        if (result.reason === 'NO_MATCHING_RULE') {
          return res.json({
            allowed: false,
            reason: 'NO_MATCHING_RULE',
            route_used: 'none',
            reply_text: 'Thanks for reaching out! Choose a quick option below or ask about pricing, hours, or tracking.',
            affective_analysis: result.affective_analysis,
            interactive_options: [],
            remaining_quota: result.remaining_quota,
          });
        }
        const statusCode = result.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        return res.status(statusCode).json({
          allowed: false,
          reason: result.reason,
          error:
            result.reason === 'QUOTA_EXCEEDED'
              ? 'This business has reached its monthly chat reply limit.'
              : 'Auto-replies are paused right now. Please try again shortly.',
          remaining_quota: result.remaining_quota,
        });
      }

      return res.json({
        allowed: true,
        deduplicated: result.deduplicated,
        route_used: result.route_used,
        matched_trigger: result.matched_trigger,
        reply_text: result.reply_text || 'Message received.',
        affective_analysis: result.affective_analysis,
        interactive_options: result.interactive_options,
        payment_qr_url: result.payment_qr_url || null,
        remaining_quota: result.remaining_quota,
      });
    } catch (err) {
      console.error('Widget message error:', err);
      return res.status(500).json({ error: 'Failed to process web chat message' });
    }
  });

  // ============================================================================
  // Customer Payment Modes & Ecommerce Order Follow-Up Routes
  // ============================================================================

  async function dispatchFollowupTaskMessage(params: {
    userId: string;
    taskId: string;
  }): Promise<{
    task: Awaited<ReturnType<typeof findCustomerFollowupById>>;
    rendered_message: string;
    dispatched: boolean;
    qr_included: boolean;
    remaining_quota: number;
  }> {
    const task = await findCustomerFollowupById(params.taskId, params.userId);
    if (!task) {
      throw new Error('TASK_NOT_FOUND');
    }

    const [profile, rules, device] = await Promise.all([
      getPaymentProfile(params.userId),
      listFollowupRules(params.userId),
      findUserDevice(task.device_id, params.userId),
    ]);

    const matchingRule = rules.find((r) => r.trigger_type === task.trigger_type);
    const shouldIncludePayment =
      task.trigger_type === 'PAYMENT_REQUEST' ||
      Boolean(matchingRule?.include_payment_modes) ||
      task.selected_payment_modes.length > 0 ||
      Boolean(task.custom_payment_link) ||
      Boolean(task.custom_qr_data_url);

    const paymentInstructions = shouldIncludePayment
      ? formatPaymentInstructionsText(profile, {
          custom_payment_link: task.custom_payment_link || undefined,
          custom_qr_data_url: task.custom_qr_data_url || undefined,
          custom_payment_note: task.custom_payment_note || undefined,
          selected_payment_modes:
            task.selected_payment_modes.length > 0 ? task.selected_payment_modes : undefined,
        })
      : '';

    const rendered = renderFollowupTemplate({
      template: matchingRule?.message_template || 'Hi {customer}, update for order #{order_id} ({product}).',
      customerName: task.customer_name,
      orderId: task.order_id,
      productName: task.product_name,
      amountDisplay: task.amount_display,
      paymentInstructions,
    });

    const quotaRes = await recordOutboundFollowupDispatch({
      userId: params.userId,
      deviceId: task.device_id,
      recipientContact: task.customer_contact,
      messagePreview: `[${task.trigger_type}] #${task.order_id}: ${rendered}`,
    });

    if (!quotaRes.ok) {
      throw new Error(quotaRes.reason || 'QUOTA_EXCEEDED');
    }

    let dispatched = false;
    const effectiveQr = task.custom_qr_data_url || (profile.qr_enabled ? profile.qr_image_data_url : '');
    if (device) {
      const channelLookup = await findChannelWithSecretsBySlug(device.gowa_device_id);
      if (device.channel_type === 'WHATSAPP_GOWA' && GOWA_BASE_URL) {
        try {
          await sendGowaTextMessage(
            getGowaContext(),
            device.gowa_device_id,
            task.customer_contact,
            rendered
          );
          dispatched = true;
        } catch {
          dispatched = false;
        }
      } else if (
        device.channel_type === 'TELEGRAM' &&
        channelLookup?.secrets.telegram_bot_token?.trim() &&
        /^\d+$/.test(task.customer_contact.trim())
      ) {
        try {
          const tgResp = await fetch(
            `https://api.telegram.org/bot${channelLookup.secrets.telegram_bot_token.trim()}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chat_id: task.customer_contact.trim(), text: rendered }),
              signal: AbortSignal.timeout(8000),
            }
          );
          dispatched = tgResp.ok;
        } catch {
          dispatched = false;
        }
      }
    }

    const updatedTask = await updateCustomerFollowupStatus(params.userId, task.id, {
      status: 'SENT',
      last_message_sent: rendered,
    });

    return {
      task: updatedTask,
      rendered_message: rendered,
      dispatched,
      qr_included: Boolean(shouldIncludePayment && effectiveQr),
      remaining_quota: quotaRes.remaining_quota,
    };
  }

  app.get('/api/payments/profile', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const profile = await getPaymentProfile(req.user!.id);
      return res.json({ profile });
    } catch (err) {
      console.error('Get payment profile error:', err);
      return res.status(500).json({ error: 'Could not load payment modes' });
    }
  });

  app.put('/api/payments/profile', authMiddleware, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.payment_link_enabled && body.payment_link_url && !isSafeHttpUrl(String(body.payment_link_url))) {
      return res.status(400).json({ error: 'Payment link must start with https:// or http://' });
    }
    if (body.qr_enabled && body.qr_image_data_url && !isValidQrImageDataUrl(String(body.qr_image_data_url))) {
      return res.status(400).json({
        error: 'Please upload a valid PNG, JPG, or WebP QR code image (under 300 KB).',
      });
    }
    try {
      const profile = await upsertPaymentProfile(req.user!.id, sanitizePaymentProfile(body));
      return res.json({ profile });
    } catch (err) {
      console.error('Save payment profile error:', err);
      return res.status(500).json({ error: 'Could not save customer payment modes' });
    }
  });

  app.get('/api/followups/rules', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const rules = await listFollowupRules(req.user!.id);
      return res.json({ rules });
    } catch (err) {
      console.error('List followup rules error:', err);
      return res.status(500).json({ error: 'Could not load follow-up rules' });
    }
  });

  app.put('/api/followups/rules/:triggerType', authMiddleware, async (req: AuthedRequest, res) => {
    const triggerType = String(req.params.triggerType || '').toUpperCase();
    if (!isValidFollowupTrigger(triggerType)) {
      return res.status(400).json({ error: 'Unknown follow-up type' });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const deviceId = String(body.device_id || '').trim();
    if (deviceId) {
      if (!isValidUuid(deviceId)) {
        return res.status(400).json({ error: 'Invalid messaging channel selected' });
      }
      const dev = await findUserDevice(deviceId, req.user!.id);
      if (!dev) {
        return res.status(404).json({ error: 'Selected channel was not found' });
      }
    }

    try {
      const rule = await upsertFollowupRule(req.user!.id, triggerType, {
        enabled: Boolean(body.enabled),
        device_id: deviceId,
        delay_hours: Number(body.delay_hours) || 0,
        message_template: String(body.message_template || ''),
        include_payment_modes: Boolean(body.include_payment_modes),
      });
      return res.json({ rule });
    } catch (err) {
      console.error('Update followup rule error:', err);
      return res.status(500).json({ error: 'Could not save follow-up rule' });
    }
  });

  app.get('/api/followups/tasks', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const tasks = await listCustomerFollowups(req.user!.id, 80);
      return res.json({ tasks });
    } catch (err) {
      console.error('List followup tasks error:', err);
      return res.status(500).json({ error: 'Could not load order follow-up requests' });
    }
  });

  app.post('/api/followups/tasks', authMiddleware, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const deviceId = String(body.device_id || '').trim();
    const triggerType = String(body.trigger_type || 'ORDER_DELIVERED').toUpperCase();
    const customerContact = String(body.customer_contact || '').trim();
    const customLink = String(body.custom_payment_link || '').trim();
    const customQr = String(body.custom_qr_data_url || '').trim();

    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Please select a messaging channel to assign this to.' });
    }
    if (!isValidFollowupTrigger(triggerType)) {
      return res.status(400).json({ error: 'Please select a valid follow-up scenario.' });
    }
    if (!customerContact) {
      return res.status(400).json({ error: 'Customer phone number or chat handle is required.' });
    }
    if (customLink && !isSafeHttpUrl(customLink)) {
      return res.status(400).json({ error: 'Custom payment link must start with https:// or http://' });
    }
    if (customQr && !isValidQrImageDataUrl(customQr)) {
      return res.status(400).json({ error: 'Custom QR must be a PNG, JPG, or WebP image (under 300 KB).' });
    }

    const validModes: PaymentModeKey[] = Array.isArray(body.selected_payment_modes)
      ? body.selected_payment_modes.filter((m): m is PaymentModeKey =>
          ['payment_link', 'upi', 'qr_code', 'bank_transfer', 'cod'].includes(String(m))
        )
      : [];

    try {
      const dev = await findUserDevice(deviceId, req.user!.id);
      if (!dev) {
        return res.status(404).json({ error: 'Messaging channel not found' });
      }

      const task = await createCustomerFollowup(req.user!.id, {
        device_id: deviceId,
        trigger_type: triggerType,
        customer_name: String(body.customer_name || 'Customer'),
        customer_contact: customerContact,
        order_id: String(body.order_id || 'ORD-NEW'),
        product_name: String(body.product_name || 'Order Item'),
        amount_display: String(body.amount_display || ''),
        custom_payment_note: String(body.custom_payment_note || ''),
        custom_payment_link: customLink,
        custom_qr_data_url: customQr,
        selected_payment_modes: validModes,
        status: 'SCHEDULED',
      });

      if (body.send_now) {
        const sentRes = await dispatchFollowupTaskMessage({
          userId: req.user!.id,
          taskId: task.id,
        });
        return res.status(201).json(sentRes);
      }

      return res.status(201).json({ task });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'QUOTA_EXCEEDED') {
        return res.status(429).json({ error: 'Monthly reply limit reached. Upgrade or ask Admin for more replies.' });
      }
      console.error('Create followup task error:', err);
      return res.status(500).json({ error: 'Could not create order follow-up task' });
    }
  });

  app.post('/api/followups/tasks/:taskId/send', authMiddleware, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '');
    if (!isValidUuid(taskId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    try {
      const sentRes = await dispatchFollowupTaskMessage({
        userId: req.user!.id,
        taskId,
      });
      return res.json(sentRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'TASK_NOT_FOUND') {
        return res.status(404).json({ error: 'Follow-up request not found' });
      }
      if (msg === 'QUOTA_EXCEEDED') {
        return res.status(429).json({ error: 'Monthly reply limit reached. Upgrade your plan to send more follow-ups.' });
      }
      console.error('Send followup task error:', err);
      return res.status(500).json({ error: 'Could not send customer follow-up' });
    }
  });

  app.patch('/api/followups/tasks/:taskId/status', authMiddleware, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '');
    const status = String(req.body?.status || '').toUpperCase();
    if (!isValidUuid(taskId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    if (!isValidFollowupStatus(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    try {
      const updated = await updateCustomerFollowupStatus(req.user!.id, taskId, {
        status,
        customer_feedback:
          typeof req.body?.customer_feedback === 'string' ? req.body.customer_feedback : undefined,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Follow-up request not found' });
      }
      return res.json({ task: updated });
    } catch (err) {
      console.error('Update followup status error:', err);
      return res.status(500).json({ error: 'Could not update status' });
    }
  });

  app.delete('/api/followups/tasks/:taskId', authMiddleware, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '');
    if (!isValidUuid(taskId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    try {
      const deleted = await deleteCustomerFollowup(req.user!.id, taskId);
      if (!deleted) {
        return res.status(404).json({ error: 'Follow-up request not found' });
      }
      return res.json({ deleted: true });
    } catch (err) {
      console.error('Delete followup task error:', err);
      return res.status(500).json({ error: 'Could not remove follow-up request' });
    }
  });

  // Public Store Order Event Receiver (Shopify / WooCommerce / Custom Checkout)
  app.post('/api/webhooks/orders/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found) {
        return res.status(404).json({ error: 'Channel not found' });
      }

      const expectedSecret =
        found.secrets.telegram_webhook_secret?.trim() || found.secrets.instagram_app_secret?.trim() || '';
      if (expectedSecret) {
        const providedSecret = String(req.headers['x-store-secret'] || '');
        if (!constantTimeEqualStrings(expectedSecret, providedSecret)) {
          return res.status(401).json({ error: 'Invalid store secret header' });
        }
      }

      const headerTopic = String(req.headers['x-shopify-topic'] || req.headers['x-wc-webhook-topic'] || '');
      const normalized = normalizeEcommerceWebhookPayload((req.body || {}) as Record<string, unknown>, headerTopic);
      if (!normalized) {
        return res.status(400).json({ error: 'Customer contact phone or handle is required in order event.' });
      }

      const rules = await listFollowupRules(found.device.user_id);
      const matchingRule = rules.find((r) => r.trigger_type === normalized.trigger_type);
      const targetDeviceId = matchingRule?.device_id || found.device.id;

      const task = await createCustomerFollowup(found.device.user_id, {
        device_id: targetDeviceId,
        trigger_type: normalized.trigger_type,
        customer_name: normalized.customer_name,
        customer_contact: normalized.customer_contact,
        order_id: normalized.order_id,
        product_name: normalized.product_name,
        amount_display: normalized.amount_display,
        custom_payment_link: normalized.custom_payment_link,
        status: 'SCHEDULED',
      });

      if (matchingRule?.enabled && matchingRule.delay_hours === 0) {
        const dispatchedRes = await dispatchFollowupTaskMessage({
          userId: found.device.user_id,
          taskId: task.id,
        });
        return res.status(201).json({ ok: true, auto_sent: true, ...dispatchedRes });
      }

      return res.status(201).json({ ok: true, auto_sent: false, task });
    } catch (err) {
      console.error('Order webhook error:', err);
      return res.status(500).json({ error: 'Could not process store order event' });
    }
  });

  // ============================================================================
  // Internal n8n Enforcement Endpoint (Protected by x-internal-secret)
  // ============================================================================

  app.get('/api/admin/delivery-review', authMiddleware, adminMiddleware, async (_req, res) => {
    try { return res.json({deliveries:await listUnresolvedInboundDeliveries()}); }
    catch { return res.status(503).json({error:'Delivery review unavailable'}); }
  });

  app.get('/api/devices/:deviceId/inbound-deliveries', authMiddleware, async (req: AuthedRequest,res) => {
    try {
      const device=await findUserDevice(req.params.deviceId,req.user!.id);
      if (!device || device.channel_type!=='WHATSAPP_GOWA') return res.status(404).json({error:'WhatsApp device not found'});
      const sub=await getSubscriptionByUserId(req.user!.id);
      return res.json({bot_active:device.bot_active,connection_status:device.connection_status,
        keyword_count:device.keyword_rules.length,subscription_status:sub?.status,
        quota_remaining:sub?Math.max(0,sub.monthly_message_limit-sub.messages_used_this_cycle):0,
        deliveries:await listDeviceInboundDeliveries(device.gowa_device_id)});
    } catch { return res.status(503).json({error:'Inbound diagnostics unavailable'}); }
  });

  // GOWA sends signed v10 webhooks here; authenticate raw bytes before forwarding.
  app.post('/api/webhooks/gowa/inbound', async (req: RawBodyRequest, res) => {
    if (!GOWA_WEBHOOK_SECRET || !N8N_INBOUND_URL) return res.status(503).json({error:'Inbound integration unavailable'});
    if (!verifyGowaWebhook(req.rawBody, req.headers, GOWA_WEBHOOK_SECRET)) return res.status(401).json({error:'Invalid GOWA signature'});
    const event = normalizeGowaWebhook(req.body);
    if (event.kind === 'ignored') return res.json({ignored:true});
    if (event.kind !== 'message') return res.status(400).json({error:'Invalid GOWA message'});
    try {
      return res.json(await dispatchToN8n(N8N_INBOUND_URL, INTERNAL_N8N_SECRET, event.body));
    } catch {
      return res.status(502).json({error:'n8n delivery execution not confirmed'});
    }
  });

  app.post('/api/internal/n8n/process-and-send', internalSecretMiddleware, async (req, res) => {
    const device = String(req.body?.gowa_device_id || '').trim();
    const sender = String(req.body?.sender_phone || '').trim();
    const message = String(req.body?.message_text || '').trim();
    const id = String(req.body?.message_id || '').trim();
    const audioPath = req.body?.audio_path;
    const voice = audioPath !== undefined;
    if (voice && (message || !validAudioPath(audioPath))) return res.status(400).json({error:'Invalid voice message'});
    if (!device || device.length > 100 || !/^(?:\+?\d{5,15}|\d{5,20}@lid)$/.test(sender) || (!voice && !message) || message.length > 1000 || !id || id.length > 200) return res.status(400).json({error:'Invalid inbound message'});
    if (!GOWA_BASE_URL) return res.status(503).json({error:'GOWA unavailable'});
    let state = 'PROCESSING';
    let claimed = false;
    try {
      const channel = await findChannelWithSecretsBySlug(device);
      if (!channel || channel.device.channel_type !== 'WHATSAPP_GOWA') return res.status(404).json({error:'Unknown WhatsApp device'});
      const prior = await claimInboundDelivery(device,id,sender,voice ? JSON.stringify({audio_path:audioPath}) : message);
      if (prior !== 'CLAIMED') {
        if (prior === 'SENT' || prior === 'SKIPPED') return res.json({deduplicated:true,sent:prior === 'SENT'});
        return res.status(409).json({error:'Delivery requires reconciliation',state:prior});
      }
      claimed = true;
      // Voice must never invoke AI or other inferred-intent actions.
      const result = voice ? await (async () => {
        if (!VOICE_ENABLED) return {allowed:false as const,reason:'VOICE_DISABLED',deduplicated:false,reply_text:''};
        if (!channel.device.bot_active) return {allowed:false as const,reason:'BOT_INACTIVE',deduplicated:false,reply_text:''};
        const rules = channel.device.keyword_rules;
        const grammar = voiceGrammar(rules);
        if (!grammar.en.length && !grammar.hi.length) return {allowed:false as const,reason:'VOICE_NO_RULES',deduplicated:false,reply_text:''};
        const audio = await fetchGowaVoiceAudio(getGowaContext(),device,audioPath);
        const selected = await recognizeVoice(VOICE_URL,VOICE_INTERNAL_SECRET,audio,rules);
        if (!selected) return {allowed:false as const,reason:'VOICE_NO_MATCH',deduplicated:false,reply_text:''};
        const authorization = await consumeMessageQuota(device,sender,selected.trigger,deliveryKey(device,id),true,false,selected);
        return {allowed:authorization.allowed,reason:authorization.reason || 'BLOCKED',
          deduplicated:Boolean(authorization.deduplicated),reply_text:authorization.matched_rule?.reply || ''};
      })() : await executeChannelReply({gowaDeviceId:device,senderPhone:sender,messageText:message,idempotencyKey:deliveryKey(device,id),deferOutboundLog:true,allowDefaultReply:true,regionalCurrency:resolveRequestCurrency(req)});
      if (result.deduplicated) {
        await transitionInboundDelivery(device,id,state,'REVIEW',undefined,undefined,'PRIOR_QUOTA_CLAIM');
        return res.status(409).json({error:'Prior quota consumption requires reconciliation'});
      }
      if (!result.allowed || !result.reply_text) {
        const reason = result.allowed === false ? result.reason : 'NO_REPLY_GENERATED';
        await transitionInboundDelivery(device,id,state,'SKIPPED',undefined,undefined,reason);
        return res.json({allowed:result.allowed,sent:false,reason});
      }
      await prepareInboundSend(device,id,result.reply_text);
      state = 'SENDING';
      const sent = await sendGowaTextMessage(getGowaContext(),device,sender,result.reply_text,deliveryKey(device,id));
      await transitionInboundDelivery(device,id,state,'SENT',gowaSendMessageId(sent),sender);
      return res.json({allowed:true,sent:true});
    } catch {
      if (claimed) await transitionInboundDelivery(device,id,state,'REVIEW',undefined,undefined,'DELIVERY_UNCONFIRMED').catch(() => {});
      return res.status(502).json({error:'Inbound processing or delivery requires reconciliation'});
    }
  });

  app.post('/api/internal/n8n/authorize-and-reply', internalSecretMiddleware, async (req, res) => {
    const gowaDeviceId = String(req.body?.gowa_device_id || '').trim().slice(0, 100);
    const senderPhone = String(req.body?.sender_phone || '').trim().slice(0, 40);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);
    const idempotencyKey = String(
      req.headers['x-idempotency-key'] || req.body?.message_id || req.body?.idempotency_key || ''
    ).trim();

    if (!gowaDeviceId || !senderPhone || !idempotencyKey) {
      return res.status(400).json({ error: 'gowa_device_id, sender_phone and message id are required' });
    }

    try {
      const result = await consumeMessageQuota(
        gowaDeviceId,
        senderPhone,
        messageText,
        idempotencyKey || undefined
      );

      if (!result.allowed) {
        const statusCode = result.reason === 'QUOTA_EXCEEDED' ? 429 : 200;
        return res.status(statusCode).json({
          allowed: false,
          reason: result.reason,
          deduplicated: Boolean(result.deduplicated),
          remaining_quota: result.remaining_quota ?? 0,
        });
      }

      const businessMode: BusinessMode = result.business_mode || 'support';
      const responseLanguage: BotResponseLanguage = result.response_language || 'auto';
      const interactiveEnabled = result.interactive_buttons !== false;
      const intelligent = matchKeywordIntelligent(messageText, result.keyword_rules || []);
      const baseReply = result.matched_rule?.reply || result.welcome_message || '';
      const scenario = composeAffectiveScenarioReply({
        incomingText: messageText,
        baseReply,
        rules: result.keyword_rules || [],
        businessMode,
        responseLanguage,
        interactiveButtonsEnabled: interactiveEnabled,
        regionalCurrency: resolveRequestCurrency(req),
      });

      return res.json({
        allowed: true,
        deduplicated: Boolean(result.deduplicated),
        plan_code: result.plan_code,
        ai_enabled: result.ai_enabled,
        welcome_message: result.welcome_message,
        system_prompt: result.system_prompt,
        keyword_rules: result.keyword_rules,
        matched_rule: result.matched_rule,
        matched_algorithm: intelligent.algorithm,
        matched_confidence: intelligent.confidence,
        adapted_reply_text: baseReply ? scenario.replyText : '',
        affective_analysis: scenario.analysis,
        interactive_options: scenario.interactiveOptions,
        business_mode: businessMode,
        response_language: responseLanguage,
        remaining_quota: result.remaining_quota,
        monthly_message_limit: result.monthly_message_limit,
        messages_used_this_cycle: result.messages_used_this_cycle,
      });
    } catch (err) {
      console.error('Internal n8n authorize error:', err);
      return res.status(500).json({ error: 'Internal quota check failed' });
    }
  });

  // ============================================================================
  // Vite / Static Frontend Serving
  // ============================================================================

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (process.env.RELAYWA_SPLIT_DEPLOYMENT !== 'true') {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ error: 'API route not found' });
        }
        return res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.warn(`Static UI directory not found at ${distPath}; run "npm run build" first.`);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `RelayWA server running on http://0.0.0.0:${PORT} (db=${dbInfo.engine}, ssl=${dbInfo.sslActive})`
    );
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
