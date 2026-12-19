import type {
  ChannelType,
  DeviceConnectionStatus,
  KeywordRule,
  MessageDirection,
  MessageStatus,
  PlanCode,
  PlanRequestStatus,
  SubscriptionStatus,
  UserRole,
} from './quotaRules';
import type { ChannelCredentialsConfig, RedactedChannelSummary } from './channelMeta';
import type { AffectiveAnalysis, BusinessMode, InteractiveReplyOption } from './affectiveEngine';
import type {
  AssistantPersonaConfig,
  AssistantTone,
  ConversationalMatchMethod,
  ConversationalMoment,
  ConversationalQuickReply,
} from './conversationalAssistant';
import type { GeoCurrencyResolution, SupportedCurrencyCode } from './geoCurrency';
import type {
  CustomerFollowupTask,
  CustomerPaymentProfile,
  FollowupRuleConfig,
  FollowupStatus,
  FollowupTriggerType,
  PaymentModeKey,
} from './commerceFollowup';
import { signOutSupabase } from './supabase';

export interface AuthProvidersResponse {
  supabase_enabled: boolean;
  supabase_url: string;
  supabase_anon_key: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: UserRole;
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
  channel_type: ChannelType;
  channel_summary: RedactedChannelSummary;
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
  qr_error?: string | null;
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
  affective_analysis?: AffectiveAnalysis;
  interactive_options?: InteractiveReplyOption[];
  payment_qr_url?: string | null;
  remaining_quota: number;
  messages_used_this_cycle?: number;
  monthly_message_limit?: number;
}

export interface SecurityOverviewResponse {
  active_sessions: Array<{
    id: string;
    ip_fingerprint: string;
    user_agent: string;
    created_at: string;
    last_seen_at: string;
    expires_at: string;
    is_current: boolean;
  }>;
  audit_logs: Array<{
    id: string;
    event_type: string;
    ip_hash: string;
    detail: string;
    created_at: string;
  }>;
  posture: {
    db_engine: 'postgres' | 'sqlite' | string;
    db_ssl_active: boolean;
    db_ssl_mode?: 'verify-full' | 'verify-ca' | 'require' | 'disabled';
    db_ssl_security_level?: 'auto' | 'verify-full' | 'verify-ca' | 'require' | 'disable';
    db_cert_count?: number;
    field_encryption: string;
    key_management?: string;
    password_kdf: string;
    session_model: string;
    transport_tls: boolean;
    brute_force_lockout: string;
  };
}

export type DbSslSecurityLevel = 'auto' | 'verify-full' | 'verify-ca' | 'require' | 'disable';

export interface DbSslCertificateSummary {
  filename: string;
  source: 'uploaded' | 'folder' | 'env_path' | 'env_pem';
  removable: boolean;
  certs: Array<{
    subject: string;
    issuer: string;
    valid_from: string;
    valid_to: string;
    is_expired: boolean;
    is_ca: boolean;
    fingerprint256: string;
    serial_number: string;
  }>;
}

export interface DbSslConfigResponse {
  engine: 'postgres' | 'sqlite';
  security_level: DbSslSecurityLevel;
  effective_mode: 'verify-full' | 'verify-ca' | 'require' | 'disabled';
  ssl_enabled: boolean;
  reject_unauthorized: boolean;
  verify_hostname: boolean;
  cert_count: number;
  certificates: DbSslCertificateSummary[];
  certs_folder_display: string;
  dropin_folder_display: string;
  reloaded?: boolean;
  test_ok?: boolean;
  test_error?: string;
}

export interface PlanRequestItem {
  id: string;
  user_id: string;
  user_email?: string;
  user_name?: string;
  current_plan?: PlanCode;
  messages_used_this_cycle?: number;
  monthly_message_limit?: number;
  device_count?: number;
  requested_plan: 'PRO' | 'BUSINESS';
  status: PlanRequestStatus;
  user_note: string;
  admin_note: string;
  reviewed_by: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface AdminTenantItem {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  plan_code: PlanCode;
  messages_used: number;
  monthly_limit: number;
  device_count: number;
  max_devices: number;
  created_at: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

// Short-lived access token kept strictly in JS memory (never localStorage/sessionStorage)
let memoryToken: string | null = null;
let activeCurrencyCode: SupportedCurrencyCode | null = null;

export function setMemoryToken(token: string | null): void {
  memoryToken = token;
}

export function setActiveApiCurrency(currency: SupportedCurrencyCode | null): void {
  activeCurrencyCode = currency;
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

async function tryRefreshAccessToken(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      credentials: 'include',
    });
    if (!res.ok) {
      setMemoryToken(null);
      return false;
    }
    const data = (await res.json()) as { token?: string };
    if (data.token) {
      setMemoryToken(data.token);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function request<T>(path: string, init: RequestInit = {}, allowRetry = true): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...(init.headers as Record<string, string> | undefined),
  };

  if (memoryToken) {
    headers['Authorization'] = `Bearer ${memoryToken}`;
  }
  if (activeCurrencyCode) {
    headers['X-Currency'] = activeCurrencyCode;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (
    res.status === 401 &&
    allowRetry &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/register') &&
    !path.startsWith('/api/auth/supabase-session') &&
    !path.startsWith('/api/auth/refresh')
  ) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed) {
      return request<T>(path, init, false);
    }
  }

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
      await request('/api/auth/logout', { method: 'POST' }, false);
    } finally {
      await signOutSupabase();
      setMemoryToken(null);
    }
  },

  async getSession() {
    const res = await request<{
      authenticated: boolean;
      token?: string;
      user: UserProfile | null;
      subscription: SubscriptionInfo | null;
    }>('/api/auth/session', {}, false);
    if (res.authenticated && res.token) {
      setMemoryToken(res.token);
    }
    return res;
  },

  async getAuthProviders() {
    return request<AuthProvidersResponse>('/api/auth/providers', {}, false);
  },

  async supabaseSyncSession(access_token: string, name?: string) {
    const res = await request<{
      token: string;
      user: UserProfile;
      subscription: SubscriptionInfo;
    }>(
      '/api/auth/supabase-session',
      {
        method: 'POST',
        body: JSON.stringify({ access_token, ...(name ? { name } : {}) }),
      },
      false
    );
    setMemoryToken(res.token);
    return res;
  },

  async getAdminStatus() {
    return request<{ admin_configured: boolean }>('/api/auth/admin-status', {}, false);
  },

  async claimAdmin(payload: { name: string; email: string; password: string; passcode?: string }) {
    const res = await request<{
      token: string;
      user: UserProfile;
      subscription: SubscriptionInfo;
    }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMemoryToken(res.token);
    return res;
  },

  async getMe() {
    return request<{ user: UserProfile; subscription: SubscriptionInfo }>('/api/auth/me');
  },

  async getSecurityOverview() {
    return request<SecurityOverviewResponse>('/api/security/overview');
  },

  async revokeOtherSessions() {
    return request<{ revoked_count: number }>('/api/security/sessions/revoke-others', {
      method: 'POST',
    });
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

  async getPlanRequests() {
    return request<{ requests: PlanRequestItem[] }>('/api/subscription/requests');
  },

  async requestPlanUpgrade(payload: { requested_plan: 'PRO' | 'BUSINESS'; user_note: string }) {
    return request<{ request: PlanRequestItem }>('/api/subscription/request-upgrade', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async cancelPlanRequest(requestId: string) {
    return request<{ cancelled: boolean }>(`/api/subscription/requests/${encodeURIComponent(requestId)}`, {
      method: 'DELETE',
    });
  },

  async getAdminOverview() {
    return request<{ requests: PlanRequestItem[]; tenants: AdminTenantItem[] }>('/api/admin/requests');
  },

  async approvePlanRequest(requestId: string, admin_note: string) {
    return request<{ request: PlanRequestItem }>(
      `/api/admin/requests/${encodeURIComponent(requestId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ admin_note }),
      }
    );
  },

  async rejectPlanRequest(requestId: string, admin_note: string) {
    return request<{ request: PlanRequestItem }>(
      `/api/admin/requests/${encodeURIComponent(requestId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ admin_note }),
      }
    );
  },

  async getAdminDbSslConfig() {
    return request<DbSslConfigResponse>('/api/admin/db-ssl');
  },

  async uploadAdminDbSslCertificate(payload: {
    filename: string;
    pem_content?: string;
    content_base64?: string;
  }) {
    return request<DbSslConfigResponse>('/api/admin/db-ssl/certificates', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminDbSslCertificate(filename: string) {
    return request<DbSslConfigResponse>(
      `/api/admin/db-ssl/certificates/${encodeURIComponent(filename)}`,
      { method: 'DELETE' }
    );
  },

  async updateAdminDbSslPolicy(security_level: DbSslSecurityLevel) {
    return request<DbSslConfigResponse>('/api/admin/db-ssl/policy', {
      method: 'PUT',
      body: JSON.stringify({ security_level }),
    });
  },

  async reloadAdminDbSslFolders() {
    return request<DbSslConfigResponse>('/api/admin/db-ssl/reload', {
      method: 'POST',
    });
  },

  async listDevices() {
    return request<{ devices: WhatsAppDevice[]; gowa_mode: 'live' | 'sandbox' }>('/api/devices');
  },

  async createDevice(
    label: string,
    channel_type: ChannelType = 'WHATSAPP_GOWA',
    options?: {
      business_mode?: BusinessMode;
      assistant_enabled?: boolean;
      assistant_name?: string;
      assistant_tone?: AssistantTone;
    }
  ) {
    return request<{ device: WhatsAppDevice }>('/api/devices/create', {
      method: 'POST',
      body: JSON.stringify({ label, channel_type, ...options }),
    });
  },

  async getDeviceQr(deviceId: string, forceRefresh = false) {
    const query = forceRefresh ? '?refresh=1' : '';
    return request<QrStatusResponse>(`/api/devices/${encodeURIComponent(deviceId)}/qr${query}`);
  },

  async getDeviceStatus(deviceId: string) {
    return request<{
      device_id: string;
      gowa_device_id: string;
      status: 'CONNECTED' | 'QR_READY' | 'DISCONNECTED';
      phone_number: string | null;
      unlinked?: boolean;
      gowa_mode: 'live' | 'sandbox';
    }>(`/api/devices/${encodeURIComponent(deviceId)}/status`);
  },

  async syncDeviceStatus(deviceId: string) {
    return request<{
      device: WhatsAppDevice;
      unlinked: boolean;
      gowa_mode: 'live' | 'sandbox';
    }>(`/api/devices/${encodeURIComponent(deviceId)}/sync-status`, {
      method: 'POST',
    });
  },

  async requestPairingCode(deviceId: string, phone: string) {
    return request<{ device_id: string; pair_code: string; reuse_seconds: number; gowa_mode: 'live' | 'sandbox' }>(
      `/api/devices/${encodeURIComponent(deviceId)}/login-code`,
      {
        method: 'POST',
        body: JSON.stringify({ phone }),
      }
    );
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
      channel_credentials?: Partial<ChannelCredentialsConfig>;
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

  async registerTelegramWebhook(deviceId: string) {
    return request<{
      ok: boolean;
      registered: boolean;
      webhook_url: string;
      message: string;
    }>(`/api/devices/${encodeURIComponent(deviceId)}/telegram-webhook`, {
      method: 'POST',
    });
  },

  async deleteDevice(deviceId: string) {
    return request<{ deleted: boolean; id: string }>(
      `/api/devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE' }
    );
  },

  async listLogs(signal?:AbortSignal) {
    return request<{ logs: MessageLogEntry[] }>('/api/logs',{signal,cache:'no-store'});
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

  async getLocaleContext(params?: { lat?: number; lon?: number; timeZone?: string }) {
    const search = new URLSearchParams();
    if (typeof params?.lat === 'number' && typeof params?.lon === 'number') {
      search.set('lat', String(params.lat));
      search.set('lon', String(params.lon));
    }
    if (params?.timeZone) {
      search.set('tz', params.timeZone);
    }
    const qs = search.toString();
    return request<GeoCurrencyResolution>(`/api/locale/context${qs ? `?${qs}` : ''}`, {}, false);
  },

  async sendWidgetMessage(
    channelSlug: string,
    payload: { session_id: string; client_msg_id: string; message_text: string }
  ) {
    return request<WebhookTestResult>(`/api/widget/${encodeURIComponent(channelSlug)}/message`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getPaymentProfile() {
    return request<{ profile: CustomerPaymentProfile }>('/api/payments/profile');
  },

  async savePaymentProfile(profile: Partial<CustomerPaymentProfile>) {
    return request<{ profile: CustomerPaymentProfile }>('/api/payments/profile', {
      method: 'PUT',
      body: JSON.stringify(profile),
    });
  },

  async listFollowupRules() {
    return request<{ rules: FollowupRuleConfig[] }>('/api/followups/rules');
  },

  async saveFollowupRule(
    triggerType: FollowupTriggerType,
    payload: {
      enabled: boolean;
      device_id: string;
      delay_hours: number;
      message_template: string;
      include_payment_modes: boolean;
    }
  ) {
    return request<{ rule: FollowupRuleConfig }>(
      `/api/followups/rules/${encodeURIComponent(triggerType)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  async listFollowupTasks() {
    return request<{ tasks: CustomerFollowupTask[] }>('/api/followups/tasks');
  },

  async createFollowupTask(payload: {
    device_id: string;
    trigger_type: FollowupTriggerType;
    customer_name: string;
    customer_contact: string;
    order_id: string;
    product_name: string;
    amount_display: string;
    currency_code?: string;
    custom_payment_note?: string;
    custom_qr_data_url?: string;
    custom_payment_link?: string;
    selected_payment_modes?: PaymentModeKey[];
    send_now?: boolean;
    confirm_in_self_chat?: boolean;
    skip_self_confirm?: boolean;
  }) {
    return request<{
      task: CustomerFollowupTask;
      rendered_message?: string;
      dispatched?: boolean;
      confirmation_required?: boolean;
      self_prompt_dispatched?: boolean;
      confirmation_prompt?: string;
      qr_included?: boolean;
      remaining_quota?: number;
    }>('/api/followups/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async sendFollowupTask(taskId: string) {
    return request<{
      task: CustomerFollowupTask;
      rendered_message: string;
      dispatched: boolean;
      qr_included: boolean;
      remaining_quota: number;
    }>(`/api/followups/tasks/${encodeURIComponent(taskId)}/send`, {
      method: 'POST',
    });
  },

  async updateFollowupTaskStatus(
    taskId: string,
    payload: { status: FollowupStatus; customer_feedback?: string }
  ) {
    return request<{ task: CustomerFollowupTask }>(
      `/api/followups/tasks/${encodeURIComponent(taskId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  async deleteFollowupTask(taskId: string) {
    return request<{ deleted: boolean }>(
      `/api/followups/tasks/${encodeURIComponent(taskId)}`,
      { method: 'DELETE' }
    );
  },

  async runSelfCommand(payload: {
    device_id: string;
    raw_message: string;
    default_dial_digits?: string;
    prefer_dial_digits?: boolean;
    currency_code?: string;
    confirm_mode_override?: 'always' | 'smart' | 'never';
  }) {
    return request<{
      kind: 'confirmation_required' | 'sent' | 'error' | 'not_command' | 'help';
      error?: string;
      tasks?: CustomerFollowupTask[];
      sent_count?: number;
      dispatched_count?: number;
      confirmation_prompt?: string;
      self_prompt_dispatched?: boolean;
    }>('/api/followups/self-command', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async confirmPendingFollowups(payload: {
    action: 'CONFIRM' | 'CANCEL';
    device_id?: string;
    amount_override?: string;
  }) {
    return request<{
      action: 'CONFIRM' | 'CANCEL';
      sent_count?: number;
      dispatched_count?: number;
      cancelled_count?: number;
      tasks: CustomerFollowupTask[];
    }>('/api/followups/confirm-pending', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async chatAssistant(payload: {
    message: string;
    session_id: string;
    channel_id?: string;
    persona: AssistantPersonaConfig;
    mode?: 'general' | 'business';
    currency?: SupportedCurrencyCode;
  }) {
    return request<{
      reply: string;
      should_reply?: boolean;
      skip_reason?: string;
      analysis?: import('./conversationAnalyzer').ConversationAnalysisResult;
      moment: ConversationalMoment;
      language: 'en' | 'hi-Latn' | 'hi' | 'es';
      used_gemini: boolean;
      assistant_name: string;
      turn_count: number;
      recent_count: number;
      quick_replies: ConversationalQuickReply[];
      has_news_links?: boolean;
      match_method: ConversationalMatchMethod;
      match_confidence: number;
      matched_phrase: string | null;
      emotion?: import('./conversationMemory').UserEmotion;
      topic?: import('./conversationMemory').ConversationTopic;
      user_memory?: import('./conversationMemory').UserKnowledgeProfile | null;
      shared_knowledge?: import('./conversationMemory').SharedKnowledgeSnapshot;
      catalog_updated?: boolean;
      catalog?: import('./businessCatalog').BusinessCatalogSnapshot;
      product_matches?: import('./businessCatalog').ProductMatchResult[];
      privacy_status?: PrivacyStatusSnapshot;
      context_graph?: import('./contextGraph').ContextGraphSnapshot;
    }>('/api/assistant/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getBusinessCatalog() {
    return request<import('./businessCatalog').BusinessCatalogSnapshot>('/api/catalog');
  },

  async seedBusinessCatalog(currency: SupportedCurrencyCode = 'INR') {
    return request<import('./businessCatalog').BusinessCatalogSnapshot>('/api/catalog/seed', {
      method: 'POST',
      body: JSON.stringify({ currency }),
    });
  },

  async saveCatalogCategory(payload: {
    id?: string;
    name: string;
    description?: string;
    aliases?: string[];
  }) {
    return request<{
      category: import('./businessCatalog').CatalogCategory;
      catalog: import('./businessCatalog').BusinessCatalogSnapshot;
    }>('/api/catalog/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteCatalogCategory(id: string) {
    return request<{
      deleted: boolean;
      catalog: import('./businessCatalog').BusinessCatalogSnapshot;
    }>(`/api/catalog/categories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async saveCatalogProduct(payload: {
    id?: string;
    name: string;
    categoryId?: string;
    categoryName?: string;
    price: number;
    currency: SupportedCurrencyCode;
    unit?: string;
    sku?: string;
    stockStatus?: import('./businessCatalog').StockStatus;
    description?: string;
    tags?: string[];
    variants?: string[];
  }) {
    return request<{
      product: import('./businessCatalog').CatalogProduct;
      catalog: import('./businessCatalog').BusinessCatalogSnapshot;
    }>('/api/catalog/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteCatalogProduct(id: string) {
    return request<{
      deleted: boolean;
      catalog: import('./businessCatalog').BusinessCatalogSnapshot;
    }>(`/api/catalog/products/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async matchCatalogProducts(query: string) {
    return request<{
      matches: import('./businessCatalog').ProductMatchResult[];
    }>('/api/catalog/match', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
  },

  async fetchGoogleProduct(query: string) {
    return request<{
      query: string;
      items: import('./businessCatalog').GoogleProductNewsItem[];
    }>('/api/catalog/google-fetch', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
  },

  async getAssistantMemory() {
    return request<{
      user_memory: import('./conversationMemory').UserKnowledgeProfile | null;
      shared_knowledge: import('./conversationMemory').SharedKnowledgeSnapshot;
    }>('/api/assistant/memory');
  },

  async clearAssistantMemory() {
    return request<{
      cleared: boolean;
      shared_knowledge: import('./conversationMemory').SharedKnowledgeSnapshot;
    }>('/api/assistant/memory', {
      method: 'DELETE',
    });
  },

  async resetAssistant(payload: {
    session_id: string;
    channel_id?: string;
    mode?: 'general' | 'business';
  }) {
    return request<{ reset: boolean; session_id: string; cleared_scopes?: number }>(
      '/api/assistant/reset',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async getPrivacySettings() {
    return request<{
      status: PrivacyStatusSnapshot;
      commands: Array<{ command: string; description: string }>;
    }>('/api/privacy/settings');
  },

  async updatePrivacySettings(patch: {
    autoReplyEnabled?: boolean;
    autoPauseOnOwnerReply?: boolean;
    ownerTakeoverCooldownMinutes?: number;
    autoAssignUnansweredEnabled?: boolean;
    autoAssignAfterMinutes?: number;
    zeroPlaintextLogs?: boolean;
  }) {
    return request<{ status: PrivacyStatusSnapshot }>('/api/privacy/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  async setPrivacyEncryptionKey(passphrase: string) {
    return request<{ status: PrivacyStatusSnapshot }>('/api/privacy/key', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    });
  },

  async clearPrivacyEncryptionKey() {
    return request<{ status: PrivacyStatusSnapshot }>('/api/privacy/key', {
      method: 'DELETE',
    });
  },

  async testPrivacyEncryptionRoundtrip() {
    return request<{
      ok: boolean;
      algorithm: string;
      fingerprint: string | null;
      grover_margin_bits: number;
      envelope_preview: string;
    }>('/api/privacy/test-roundtrip', {
      method: 'POST',
    });
  },

  async updateChatTakeover(payload: {
    action: 'pause' | 'resume';
    scope_key: string;
    contact_key: string;
    reason?: 'owner_replied' | 'manual_pause';
    cooldown_minutes?: number;
  }) {
    return request<{ status: PrivacyStatusSnapshot }>('/api/privacy/takeover', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async assignBotToChat(payload: {
    action: 'assign' | 'unassign' | 'reply_now' | 'assign_all';
    scope_key?: string;
    contact_key?: string;
    mode?: 'new_only' | 'reply_and_new';
    duration_minutes?: number;
  }) {
    return request<{
      status: PrivacyStatusSnapshot;
      result?: { contactKey: string; scopeKey: string; replied: boolean; reason: string };
      batch?: { totalWaiting: number; processed: number; repliedCount: number };
    }>('/api/privacy/assign', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getContextGraph() {
    return request<{ graph: import('./contextGraph').ContextGraphSnapshot }>(
      '/api/privacy/context-graph'
    );
  },

  async clearContextGraph() {
    return request<{ graph: import('./contextGraph').ContextGraphSnapshot }>(
      '/api/privacy/context-graph',
      { method: 'DELETE' }
    );
  },
};

export interface PrivacyStatusSnapshot {
  autoReplyEnabled: boolean;
  autoPauseOnOwnerReply: boolean;
  ownerTakeoverCooldownMinutes: number;
  autoAssignUnansweredEnabled: boolean;
  autoAssignAfterMinutes: number;
  zeroPlaintextLogs: boolean;
  encryption: {
    enabled: boolean;
    unlocked: boolean;
    fingerprint: string | null;
    strengthLabel: 'Weak' | 'Fair' | 'Strong' | 'Very Strong' | null;
    estimatedBits: number;
    groverMarginBits: number;
    algorithm: 'AES-256-GCM + PBKDF2-SHA256';
    updatedAt: string | null;
  };
  pausedChats: Array<{
    scopeKey: string;
    contactKey: string;
    pausedAt: string;
    expiresAt: string;
    reason: 'owner_replied' | 'manual_pause';
  }>;
  assignedChats: Array<{
    scopeKey: string;
    contactKey: string;
    mode: 'new_only' | 'reply_and_new';
    assignedAt: string;
    expiresAt: string | null;
    assignedBy: 'owner_command' | 'dashboard' | 'auto_timeout';
  }>;
  waitingChats: Array<{
    scopeKey: string;
    contactKey: string;
    waitingSince: string;
    lastMessageAt: string;
    messageCount: number;
    autoAttempted: boolean;
  }>;
  updatedAt: string;
}
