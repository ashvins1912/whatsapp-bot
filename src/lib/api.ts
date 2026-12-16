import type {
  DeviceConnectionStatus,
  KeywordRule,
  MessageDirection,
  MessageStatus,
  PlanCode,
  SubscriptionStatus,
} from './quotaRules';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  created_at: string;
}

export interface SubscriptionInfo {
  id: string;
  user_id: string;
  plan_code: PlanCode;
  status: SubscriptionStatus;
  max_devices: number;
  monthly_message_limit: number;
  messages_used_this_cycle: number;
  cycle_reset_at: string;
  ai_enabled: boolean;
  updated_at: string;
}

export interface UsageSummaryResponse {
  plan_code: PlanCode;
  status: SubscriptionStatus;
  max_devices: number;
  connected_devices: number;
  monthly_message_limit: number;
  messages_used_this_cycle: number;
  remaining_quota: number;
  usage_percentage: number;
  cycle_reset_at: string;
  ai_enabled: boolean;
}

export interface WhatsAppDevice {
  id: string;
  user_id: string;
  gowa_device_id: string;
  phone_number: string | null;
  connection_status: DeviceConnectionStatus;
  bot_active: boolean;
  welcome_message: string;
  system_prompt: string;
  keyword_rules: KeywordRule[];
  created_at: string;
  updated_at: string;
}

export interface QrStatusResponse {
  device_id: string;
  gowa_device_id: string;
  status: DeviceConnectionStatus;
  phone_number: string | null;
  qr_link: string | null;
  qr_duration: number;
  gowa_mode?: 'live' | 'sandbox';
}

export interface MessageLogEntry {
  id: string;
  user_id: string;
  device_id: string;
  gowa_device_id?: string;
  recipient_phone: string;
  direction: MessageDirection;
  status: MessageStatus;
  message_preview: string;
  created_at: string;
}

export interface WebhookTestResult {
  allowed: boolean;
  reason?: string;
  route_used?: 'keyword' | 'ai_agent' | 'welcome' | 'none';
  matched_trigger?: string | null;
  reply_text?: string;
  remaining_quota: number;
  messages_used_this_cycle?: number;
  monthly_message_limit?: number;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

// Keep auth token strictly in JS memory (never in localStorage/sessionStorage);
// HttpOnly cookie handles reload persistence seamlessly.
let memoryToken: string | null = null;

export function setMemoryToken(token: string | null): void {
  memoryToken = token;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...(init.headers as Record<string, string> | undefined),
  };

  if (memoryToken) {
    headers['Authorization'] = `Bearer ${memoryToken}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }

  if (!res.ok) {
    throw new ApiError(
      String(data.error || `Request failed (${res.status})`),
      res.status,
      data.code ? String(data.code) : undefined
    );
  }

  return data as T;
}

export const api = {
  async register(payload: { name: string; email: string; password: string }) {
    const res = await request<{
      token: string;
      user: UserProfile;
      subscription: SubscriptionInfo;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMemoryToken(res.token);
    return res;
  },

  async login(payload: { email: string; password: string }) {
    const res = await request<{
      token: string;
      user: UserProfile;
      subscription: SubscriptionInfo;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMemoryToken(res.token);
    return res;
  },

  async logout() {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } finally {
      setMemoryToken(null);
    }
  },

  async getSession() {
    return request<{
      authenticated: boolean;
      user: UserProfile | null;
      subscription: SubscriptionInfo | null;
    }>('/api/auth/session');
  },

  async getMe() {
    return request<{ user: UserProfile; subscription: SubscriptionInfo }>('/api/auth/me');
  },

  async getUsage() {
    return request<UsageSummaryResponse>('/api/subscription/usage');
  },

  async upgradePlan(plan_code: PlanCode) {
    return request<{
      subscription: SubscriptionInfo;
      checkout: { provider: string; status: string; plan_code: PlanCode; amount_usd: number };
    }>('/api/subscription/upgrade', {
      method: 'POST',
      body: JSON.stringify({ plan_code }),
    });
  },

  async listDevices() {
    return request<{ devices: WhatsAppDevice[]; gowa_mode: 'live' | 'sandbox' }>('/api/devices');
  },

  async createDevice(label: string) {
    return request<{ device: WhatsAppDevice }>('/api/devices/create', {
      method: 'POST',
      body: JSON.stringify({ label }),
    });
  },

  async getDeviceQr(deviceId: string) {
    return request<QrStatusResponse>(`/api/devices/${encodeURIComponent(deviceId)}/qr`);
  },

  async simulatePairDevice(deviceId: string) {
    return request<{ device: WhatsAppDevice }>(
      `/api/devices/${encodeURIComponent(deviceId)}/simulate-pair`,
      { method: 'POST' }
    );
  },

  async updateDeviceConfig(
    deviceId: string,
    payload: {
      bot_active: boolean;
      welcome_message: string;
      system_prompt: string;
      keyword_rules: KeywordRule[];
    }
  ) {
    return request<{ device: WhatsAppDevice }>(
      `/api/devices/${encodeURIComponent(deviceId)}/config`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  async deleteDevice(deviceId: string) {
    return request<{ deleted: boolean; id: string }>(
      `/api/devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE' }
    );
  },

  async listLogs() {
    return request<{ logs: MessageLogEntry[] }>('/api/logs');
  },

  async testWebhook(deviceId: string, payload: { sender_phone: string; message_text: string }) {
    return request<WebhookTestResult>(
      `/api/devices/${encodeURIComponent(deviceId)}/test-webhook`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },
};
