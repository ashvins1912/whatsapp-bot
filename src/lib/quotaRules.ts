import { matchKeywordIntelligent } from './intelligentMatcher';

export type PlanCode = 'FREE' | 'PRO' | 'BUSINESS';
export type SubscriptionStatus = 'ACTIVE' | 'EXPIRED' | 'PAST_DUE';
export type DeviceConnectionStatus = 'DISCONNECTED' | 'QR_READY' | 'CONNECTED';
export type ChannelType = 'WHATSAPP_GOWA' | 'TELEGRAM' | 'INSTAGRAM' | 'WEB_WIDGET';
export type MessageDirection = 'INBOUND' | 'OUTBOUND';
export type MessageStatus = 'SENT' | 'BLOCKED_QUOTA_EXCEEDED' | 'FAILED';
export type UserRole = 'USER' | 'ADMIN';
export type PlanRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export function isValidChannelType(value: unknown): value is ChannelType {
  return (
    value === 'WHATSAPP_GOWA' ||
    value === 'TELEGRAM' ||
    value === 'INSTAGRAM' ||
    value === 'WEB_WIDGET'
  );
}

export interface KeywordRule {
  id: string;
  trigger: string;
  reply: string;
  matchType: 'contains' | 'exact';
}

export interface PlanDefinition {
  plan_code: PlanCode;
  name: string;
  audience: string;
  price_monthly: number;
  max_devices: number;
  monthly_message_limit: number;
  ai_enabled: boolean;
  custom_welcome: boolean;
  webhook_forwarding: boolean;
  priority_rate_limit: boolean;
  features: string[];
}

export const PLAN_DEFINITIONS: Record<PlanCode, PlanDefinition> = {
  FREE: {
    plan_code: 'FREE',
    name: 'Free',
    audience: 'For getting started with automated replies',
    price_monthly: 0,
    max_devices: 1,
    monthly_message_limit: 100,
    ai_enabled: false,
    custom_welcome: false,
    webhook_forwarding: false,
    priority_rate_limit: false,
    features: [
      '1 Connected Messaging Channel',
      '100 Auto-Replies / month',
      'Smart Keyword & Multilingual Replies',
      'Quick QR Connect & Message History',
    ],
  },
  PRO: {
    plan_code: 'PRO',
    name: 'Pro',
    audience: 'For growing businesses & smart AI support',
    price_monthly: 29,
    max_devices: 2,
    monthly_message_limit: 2500,
    ai_enabled: true,
    custom_welcome: true,
    webhook_forwarding: false,
    priority_rate_limit: false,
    features: [
      '2 Connected Messaging Channels',
      '2,500 Auto-Replies / month',
      'Smart Keyword + AI Assistant Replies',
      'Custom Welcome Greeting',
    ],
  },
  BUSINESS: {
    plan_code: 'BUSINESS',
    name: 'Business',
    audience: 'For multi-channel teams & high volume',
    price_monthly: 99,
    max_devices: 5,
    monthly_message_limit: 15000,
    ai_enabled: true,
    custom_welcome: true,
    webhook_forwarding: true,
    priority_rate_limit: true,
    features: [
      '5 Connected Messaging Channels',
      '15,000 Auto-Replies / month',
      'AI Assistant + Custom Welcome',
      'External App Sync & Priority Speed',
    ],
  },
};

export type QuotaSeverity = 'nominal' | 'warning' | 'exceeded';

export interface QuotaSummary {
  used: number;
  limit: number;
  remaining: number;
  percentage: number;
  severity: QuotaSeverity;
}

export function computeQuotaSummary(used: number, limit: number): QuotaSummary {
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeUsed = Math.max(0, Math.floor(used));
  const remaining = Math.max(0, safeLimit - safeUsed);
  const rawPct = Math.round((safeUsed / safeLimit) * 100);
  const percentage = Math.min(100, Math.max(0, rawPct));

  let severity: QuotaSeverity = 'nominal';
  if (safeUsed >= safeLimit) {
    severity = 'exceeded';
  } else if (percentage >= 80) {
    severity = 'warning';
  }

  return {
    used: safeUsed,
    limit: safeLimit,
    remaining,
    percentage,
    severity,
  };
}

export function canAddDevice(activeDeviceCount: number, maxDevices: number): boolean {
  return activeDeviceCount < maxDevices;
}

export function validateDeviceConfigForPlan(
  planCode: PlanCode,
  payload: {
    system_prompt?: string;
    welcome_message?: string;
  }
): { valid: boolean; reason?: string } {
  const plan = PLAN_DEFINITIONS[planCode];
  if (!plan.ai_enabled && payload.system_prompt && payload.system_prompt.trim().length > 0) {
    return {
      valid: false,
      reason: 'Custom AI assistant instructions require a Pro or Business plan.',
    };
  }
  if (!plan.custom_welcome && payload.welcome_message && payload.welcome_message.trim().length > 0) {
    return {
      valid: false,
      reason: 'Custom welcome greetings require a Pro or Business plan.',
    };
  }
  return { valid: true };
}

export function matchKeywordRule(
  incomingText: string,
  rules: KeywordRule[]
): KeywordRule | null {
  return matchKeywordIntelligent(incomingText, rules).rule;
}

export { matchKeywordIntelligent };

export function isValidPlanCode(value: unknown): value is PlanCode {
  return value === 'FREE' || value === 'PRO' || value === 'BUSINESS';
}

export function sanitizeGowaDeviceId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}
