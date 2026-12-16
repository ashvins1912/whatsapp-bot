import { useEffect, useState, type FormEvent } from 'react';
import {
  AtSign,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Link2,
  Lock,
  MessageSquare,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Settings2,
  Smartphone,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { ApiError, api, type WhatsAppDevice } from '../lib/api';
import {
  canAddDevice,
  type ChannelType,
  type KeywordRule,
  type PlanCode,
} from '../lib/quotaRules';
import {
  BOT_PRESET_TEMPLATES,
  simulateBotDryRun,
  type BotPresetTemplate,
} from '../lib/botTemplates';
import {
  CHANNEL_META,
  buildWebWidgetEmbedSnippet,
  type ChannelCredentialsConfig,
} from '../lib/channelMeta';
import { WebWidgetPreviewModal } from './WebWidgetPreviewModal';

interface DeviceConnectCardProps {
  devices: WhatsAppDevice[];
  maxDevices: number;
  planCode: PlanCode;
  aiEnabled: boolean;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenPlans: () => void;
}

const CHANNEL_ORDER: ChannelType[] = ['WHATSAPP_GOWA', 'TELEGRAM', 'INSTAGRAM', 'WEB_WIDGET'];

function ChannelIcon({ type, className }: { type: ChannelType; className?: string }) {
  switch (type) {
    case 'TELEGRAM':
      return <Send className={className} aria-hidden="true" />;
    case 'INSTAGRAM':
      return <AtSign className={className} aria-hidden="true" />;
    case 'WEB_WIDGET':
      return <Globe className={className} aria-hidden="true" />;
    default:
      return <Smartphone className={className} aria-hidden="true" />;
  }
}

export function DeviceConnectCard({
  devices,
  maxDevices,
  planCode,
  aiEnabled,
  loading,
  onRefresh,
  onOpenPlans,
}: DeviceConnectCardProps) {
  const [creating, setCreating] = useState(false);
  const [selectedChannelType, setSelectedChannelType] = useState<ChannelType>('WHATSAPP_GOWA');
  const [deviceLabel, setDeviceLabel] = useState('');
  const [showCreatePrompt, setShowCreatePrompt] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live QR Modal state (WhatsApp GOWA)
  const [qrDevice, setQrDevice] = useState<WhatsAppDevice | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState<string>('QR_READY');
  const [qrMode, setQrMode] = useState<'live' | 'sandbox'>('sandbox');
  const [pairingInProgress, setPairingInProgress] = useState(false);

  // Live Web Chat Widget Tester Modal
  const [widgetDevice, setWidgetDevice] = useState<WhatsAppDevice | null>(null);

  // Bot Configuration Drawer state
  const [configDevice, setConfigDevice] = useState<WhatsAppDevice | null>(null);
  const [botActive, setBotActive] = useState(false);
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [keywordRules, setKeywordRules] = useState<KeywordRule[]>([]);
  const [newTrigger, setNewTrigger] = useState('');
  const [newReply, setNewReply] = useState('');
  const [newMatchType, setNewMatchType] = useState<'contains' | 'exact'>('contains');

  // Channel-specific credential fields
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [telegramWebhookSecret, setTelegramWebhookSecret] = useState('');
  const [instagramPageId, setInstagramPageId] = useState('');
  const [instagramAccessToken, setInstagramAccessToken] = useState('');
  const [instagramVerifyToken, setInstagramVerifyToken] = useState('');
  const [instagramAppSecret, setInstagramAppSecret] = useState('');
  const [widgetTitle, setWidgetTitle] = useState('');
  const [widgetGreeting, setWidgetGreeting] = useState('');
  const [allowedOrigins, setAllowedOrigins] = useState('*');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [syncingTelegram, setSyncingTelegram] = useState(false);

  const [savingConfig, setSavingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSuccess, setConfigSuccess] = useState<string | null>(null);
  const [dryRunMessage, setDryRunMessage] = useState('Can you send pricing?');

  const [deletingId, setDeletingId] = useState<string | null>(null);

  const allowAdd = canAddDevice(devices.length, maxDevices);

  // Poll /api/devices/:deviceId/qr every 3 seconds while QR Modal is open
  useEffect(() => {
    if (!qrDevice) return;
    let cancelled = false;

    async function pollQr() {
      if (!qrDevice) return;
      try {
        const res = await api.getDeviceQr(qrDevice.id);
        if (cancelled) return;
        setQrImage(res.qr_link);
        setQrStatus(res.status);
        if (res.gowa_mode) setQrMode(res.gowa_mode);

        if (res.status === 'CONNECTED') {
          await onRefresh();
          if (!cancelled) {
            setQrDevice(null);
            setQrImage(null);
          }
        }
      } catch (err) {
        if (!cancelled && err instanceof ApiError) {
          setError(err.message);
        }
      }
    }

    pollQr();
    const interval = window.setInterval(pollQr, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [qrDevice, onRefresh]);

  function openConfigDrawer(device: WhatsAppDevice) {
    setConfigDevice(device);
    setBotActive(device.bot_active);
    setWelcomeMessage(device.welcome_message || '');
    setSystemPrompt(device.system_prompt || '');
    setKeywordRules(device.keyword_rules || []);
    setNewTrigger('');
    setNewReply('');
    setNewMatchType('contains');

    setTelegramBotToken('');
    setTelegramWebhookSecret('');
    setInstagramPageId(device.channel_summary?.instagram_page_id || '');
    setInstagramAccessToken('');
    setInstagramVerifyToken('');
    setInstagramAppSecret('');
    setWidgetTitle(device.channel_summary?.widget_title || 'RelayWA Support');
    setWidgetGreeting(
      device.channel_summary?.widget_greeting || 'Hi! How can we help you today?'
    );
    setAllowedOrigins(device.channel_summary?.allowed_origins || '*');

    setConfigError(null);
    setConfigSuccess(null);
  }

  async function handleCreateDevice(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const defaultLabel =
        selectedChannelType === 'TELEGRAM'
          ? 'tg-bot'
          : selectedChannelType === 'INSTAGRAM'
            ? 'ig-dm'
            : selectedChannelType === 'WEB_WIDGET'
              ? 'web-chat'
              : 'support';
      const label = deviceLabel.trim() || defaultLabel;
      const res = await api.createDevice(label, selectedChannelType);
      setDeviceLabel('');
      setShowCreatePrompt(false);
      await onRefresh();

      if (res.device.channel_type === 'WHATSAPP_GOWA') {
        setQrDevice(res.device);
      } else if (res.device.channel_type === 'WEB_WIDGET') {
        setWidgetDevice(res.device);
      } else {
        openConfigDrawer(res.device);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not register new bot channel.');
      }
    } finally {
      setCreating(false);
    }
  }

  async function handleSimulatePair() {
    if (!qrDevice) return;
    setPairingInProgress(true);
    setError(null);
    try {
      await api.simulatePairDevice(qrDevice.id);
      await onRefresh();
      setQrDevice(null);
      setQrImage(null);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      }
    } finally {
      setPairingInProgress(false);
    }
  }

  async function handleToggleBotQuick(device: WhatsAppDevice) {
    setError(null);
    try {
      await api.updateDeviceConfig(device.id, {
        bot_active: !device.bot_active,
        welcome_message: device.welcome_message,
        system_prompt: device.system_prompt,
        keyword_rules: device.keyword_rules,
      });
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      }
    }
  }

  function handleAddKeywordRule() {
    const trigger = newTrigger.trim();
    const reply = newReply.trim();
    if (!trigger || !reply) {
      setConfigError('Enter both a keyword trigger and a reply message.');
      return;
    }
    setConfigError(null);
    setKeywordRules((prev) => [
      ...prev,
      {
        id: `rule-${Date.now()}`,
        trigger,
        reply,
        matchType: newMatchType,
      },
    ]);
    setNewTrigger('');
    setNewReply('');
  }

  function handleRemoveKeywordRule(ruleId: string) {
    setKeywordRules((prev) => prev.filter((r) => r.id !== ruleId));
  }

  function handleApplyPreset(preset: BotPresetTemplate) {
    setKeywordRules(
      preset.keyword_rules.map((r, idx) => ({
        ...r,
        id: `${preset.id}-${idx}-${Date.now()}`,
      }))
    );
    if (aiEnabled) {
      setWelcomeMessage(preset.welcome_message);
      setSystemPrompt(preset.system_prompt);
    }
    setConfigError(null);
    setConfigSuccess(`Loaded "${preset.name}" template. Review and save to activate.`);
    if (preset.keyword_rules[0]) {
      setDryRunMessage(preset.keyword_rules[0].trigger);
    }
  }

  async function handleCopyText(text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 2000);
  }

  async function handleSyncTelegramWebhook() {
    if (!configDevice) return;
    setSyncingTelegram(true);
    setConfigError(null);
    setConfigSuccess(null);
    try {
      const res = await api.registerTelegramWebhook(configDevice.id);
      setConfigSuccess(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        setConfigError(err.message);
      } else {
        setConfigError('Failed to register Telegram webhook.');
      }
    } finally {
      setSyncingTelegram(false);
    }
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    if (!configDevice) return;
    setConfigError(null);
    setConfigSuccess(null);
    setSavingConfig(true);
    try {
      let channelCredentials: Partial<ChannelCredentialsConfig> | undefined;
      if (configDevice.channel_type === 'TELEGRAM') {
        channelCredentials = {
          ...(telegramBotToken.trim() ? { telegram_bot_token: telegramBotToken.trim() } : {}),
          ...(telegramWebhookSecret.trim()
            ? { telegram_webhook_secret: telegramWebhookSecret.trim() }
            : {}),
        };
      } else if (configDevice.channel_type === 'INSTAGRAM') {
        channelCredentials = {
          instagram_page_id: instagramPageId.trim(),
          ...(instagramAccessToken.trim()
            ? { instagram_access_token: instagramAccessToken.trim() }
            : {}),
          ...(instagramVerifyToken.trim()
            ? { instagram_verify_token: instagramVerifyToken.trim() }
            : {}),
          ...(instagramAppSecret.trim()
            ? { instagram_app_secret: instagramAppSecret.trim() }
            : {}),
        };
      } else if (configDevice.channel_type === 'WEB_WIDGET') {
        channelCredentials = {
          widget_title: widgetTitle.trim() || 'RelayWA Support',
          widget_greeting: widgetGreeting.trim() || 'Hi! How can we help you today?',
          allowed_origins: allowedOrigins.trim() || '*',
        };
      }

      const res = await api.updateDeviceConfig(configDevice.id, {
        bot_active: botActive,
        welcome_message: aiEnabled ? welcomeMessage : '',
        system_prompt: aiEnabled ? systemPrompt : '',
        keyword_rules: keywordRules,
        channel_credentials: channelCredentials,
      });
      setConfigDevice(res.device);
      setTelegramBotToken('');
      setTelegramWebhookSecret('');
      setInstagramAccessToken('');
      setInstagramVerifyToken('');
      setInstagramAppSecret('');
      await onRefresh();
      setConfigSuccess('Channel credentials and bot rules saved.');
    } catch (err) {
      if (err instanceof ApiError) {
        setConfigError(err.message);
      } else {
        setConfigError('Failed to save configuration.');
      }
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleDeleteDevice(device: WhatsAppDevice) {
    setDeletingId(device.id);
    setError(null);
    try {
      await api.deleteDevice(device.id);
      if (configDevice?.id === device.id) {
        setConfigDevice(null);
      }
      if (widgetDevice?.id === device.id) {
        setWidgetDevice(null);
      }
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      }
    } finally {
      setDeletingId(null);
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <section
      aria-label="Connected bot channels and rules"
      className="bg-white border border-slate-200 rounded-xl"
    >
      <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Connected Bot Channels &amp; Rules
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Connect WhatsApp (GOWA), Telegram bots, Instagram DMs, or an embeddable Web Chat UI under one shared quota.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!allowAdd && (
            <button
              type="button"
              onClick={onOpenPlans}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 whitespace-nowrap cursor-pointer"
            >
              Upgrade for more slots
            </button>
          )}
          <button
            type="button"
            disabled={!allowAdd}
            title={
              allowAdd
                ? 'Connect a new bot channel'
                : `Plan limit reached (${devices.length}/${maxDevices} channels). Upgrade to add more.`
            }
            onClick={() => {
              setError(null);
              setShowCreatePrompt((prev) => !prev);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Bot Channel</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {showCreatePrompt && allowAdd && (
        <form
          onSubmit={handleCreateDevice}
          className="mx-6 mt-5 p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-4"
        >
          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
              1. Choose Messaging Channel
            </span>
            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {CHANNEL_ORDER.map((type) => {
                const meta = CHANNEL_META[type];
                const selected = selectedChannelType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setSelectedChannelType(type)}
                    className={`text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                      selected
                        ? 'border-emerald-600 bg-emerald-50/70'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <ChannelIcon
                        type={type}
                        className={`h-4 w-4 ${selected ? 'text-emerald-700' : 'text-slate-500'}`}
                      />
                      <span>{meta.label}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-snug">{meta.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1">
              <label htmlFor="new-device-label" className="block text-xs font-medium text-slate-700">
                2. Channel Slug Prefix (optional)
              </label>
              <input
                id="new-device-label"
                type="text"
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                placeholder={
                  selectedChannelType === 'TELEGRAM'
                    ? 'e.g. support-tg'
                    : selectedChannelType === 'INSTAGRAM'
                      ? 'e.g. brand-ig'
                      : selectedChannelType === 'WEB_WIDGET'
                        ? 'e.g. site-chat'
                        : 'e.g. sales, support-eu'
                }
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowCreatePrompt(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {creating
                  ? 'Provisioning...'
                  : selectedChannelType === 'WHATSAPP_GOWA'
                    ? 'Generate QR Session'
                    : selectedChannelType === 'WEB_WIDGET'
                      ? 'Create Web Widget'
                      : `Connect ${CHANNEL_META[selectedChannelType].shortLabel}`}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Channel List */}
      <div className="p-6">
        {loading ? (
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-24 rounded-lg border border-slate-200 bg-slate-50 animate-pulse" />
            ))}
          </div>
        ) : devices.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-slate-300 rounded-xl">
            <Smartphone className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-semibold text-slate-900">
              No bot channels connected yet
            </h3>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              Add WhatsApp (GOWA), Telegram Bot, Instagram DM, or an embeddable Web Chat UI to start handling automated replies.
            </p>
            <button
              type="button"
              onClick={() => setShowCreatePrompt(true)}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Bot Channel</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
            {devices.map((device) => {
              const isConnected = device.connection_status === 'CONNECTED';
              const isQrReady = device.connection_status === 'QR_READY';
              const channelMeta = CHANNEL_META[device.channel_type || 'WHATSAPP_GOWA'];

              const connectionDescriptor =
                device.channel_type === 'WEB_WIDGET'
                  ? device.channel_summary?.widget_title || 'Web Chat Ready'
                  : device.channel_type === 'TELEGRAM'
                    ? device.channel_summary?.has_telegram_token
                      ? 'Bot Token Saved'
                      : 'Add @BotFather token'
                    : device.channel_type === 'INSTAGRAM'
                      ? device.channel_summary?.has_instagram_token
                        ? `IG Page ${device.channel_summary.instagram_page_id || 'Linked'}`
                        : 'Add Meta Page token'
                      : device.phone_number || 'Awaiting QR pairing';

              return (
                <div
                  key={device.id}
                  className="p-5 bg-white flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <ChannelIcon type={device.channel_type || 'WHATSAPP_GOWA'} className="h-3.5 w-3.5 text-slate-500" />
                        <span>{channelMeta.shortLabel}</span>
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {device.gowa_device_id}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          isConnected
                            ? 'text-emerald-700'
                            : isQrReady
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {isConnected ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : isQrReady ? (
                          <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isConnected
                            ? 'Connected'
                            : isQrReady
                              ? 'QR Ready'
                              : 'Setup Pending'}
                        </span>
                      </span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="font-mono tabular-nums">{connectionDescriptor}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {device.keyword_rules.length} keyword{' '}
                        {device.keyword_rules.length === 1 ? 'rule' : 'rules'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {aiEnabled && device.system_prompt
                          ? 'AI prompt configured'
                          : aiEnabled
                            ? 'AI fallback ready'
                            : 'Keyword mode'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={device.bot_active}
                      aria-label={`Toggle bot automation for ${device.gowa_device_id}`}
                      onClick={() => handleToggleBotQuick(device)}
                      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        device.bot_active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <span>{device.bot_active ? 'Bot ON' : 'Bot OFF'}</span>
                    </button>

                    {device.channel_type === 'WHATSAPP_GOWA' && !isConnected && (
                      <button
                        type="button"
                        onClick={() => setQrDevice(device)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
                      >
                        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Scan QR</span>
                      </button>
                    )}

                    {device.channel_type === 'WEB_WIDGET' && (
                      <button
                        type="button"
                        onClick={() => setWidgetDevice(device)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Test Web Chat UI</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openConfigDrawer(device)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                    >
                      <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Configure Bot</span>
                    </button>

                    <button
                      type="button"
                      disabled={deletingId === device.id}
                      onClick={() => handleDeleteDevice(device)}
                      aria-label={`Remove channel ${device.gowa_device_id}`}
                      className="inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live QR Code Scanner Modal (WhatsApp GOWA) */}
      {qrDevice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="qr-modal-title" className="font-display text-lg font-bold text-slate-900">
                  Pair WhatsApp Device
                </h3>
                <p className="mt-1 text-xs text-slate-600 font-mono">
                  {qrDevice.gowa_device_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQrDevice(null)}
                aria-label="Close QR scanner"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-6">
              {qrImage ? (
                <img
                  src={qrImage}
                  alt={`WhatsApp QR pairing code for ${qrDevice.gowa_device_id}`}
                  referrerPolicy="no-referrer"
                  className="h-52 w-52 rounded-lg border border-slate-200 bg-white p-2 object-contain"
                />
              ) : (
                <div className="h-52 w-52 flex flex-col items-center justify-center text-slate-500">
                  <RefreshCw className="h-6 w-6 animate-spin text-emerald-600" aria-hidden="true" />
                  <span className="mt-2 text-xs">Requesting QR from GOWA...</span>
                </div>
              )}

              <p className="mt-4 text-xs text-slate-600 text-center">
                Open WhatsApp on your phone, go to Linked Devices, and scan this code. Polling status every 3s ({qrStatus}).
              </p>
            </div>

            {qrMode === 'sandbox' && (
              <div className="mt-4 pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  Preview gateway active
                </span>
                <button
                  type="button"
                  disabled={pairingInProgress}
                  onClick={handleSimulatePair}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {pairingInProgress ? 'Pairing...' : 'Simulate WhatsApp Scan'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive Web Chat Widget Tester Modal */}
      {widgetDevice && (
        <WebWidgetPreviewModal
          device={widgetDevice}
          onClose={() => setWidgetDevice(null)}
          onRefresh={onRefresh}
        />
      )}

      {/* Bot Configuration Drawer */}
      {configDevice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="config-drawer-title"
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
        >
          <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 id="config-drawer-title" className="font-display text-lg font-bold text-slate-900">
                  {CHANNEL_META[configDevice.channel_type || 'WHATSAPP_GOWA'].label} Configuration
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  {configDevice.gowa_device_id} ·{' '}
                  {configDevice.phone_number ||
                    CHANNEL_META[configDevice.channel_type || 'WHATSAPP_GOWA'].shortLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfigDevice(null)}
                aria-label="Close bot configuration"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="flex-1 overflow-y-auto p-6 space-y-6">
              {configError && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {configError}
                </div>
              )}
              {configSuccess && (
                <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                  {configSuccess}
                </div>
              )}

              {/* Master Bot Toggle */}
              <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-200">
                <div>
                  <div className="text-sm font-semibold text-slate-900">Master Auto-Reply Switch</div>
                  <div className="text-xs text-slate-600">
                    When disabled, inbound webhooks or widget messages are paused without consuming quota.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={botActive}
                  aria-label="Master Auto-Reply Switch"
                  onClick={() => setBotActive((prev) => !prev)}
                  className={`relative inline-flex h-7 w-12 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                    botActive ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 rounded-full bg-white transition-transform ${
                      botActive ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Channel-Specific Credentials & Endpoints */}
              {configDevice.channel_type === 'TELEGRAM' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Send className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Telegram Bot API Credentials</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">AES-256-GCM encrypted</span>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700">Inbound Webhook URL</span>
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        aria-label="Telegram webhook URL"
                        value={`${origin}/api/webhooks/telegram/${configDevice.gowa_device_id}`}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(`${origin}/api/webhooks/telegram/${configDevice.gowa_device_id}`)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        disabled={syncingTelegram}
                        onClick={handleSyncTelegramWebhook}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{syncingTelegram ? 'Syncing...' : 'Sync'}</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="tg-token" className="block text-xs font-medium text-slate-700">
                      Bot Token from @BotFather
                    </label>
                    <input
                      id="tg-token"
                      type="password"
                      value={telegramBotToken}
                      onChange={(e) => setTelegramBotToken(e.target.value)}
                      placeholder={
                        configDevice.channel_summary?.has_telegram_token
                          ? '•••• saved in encrypted vault (enter to rotate)'
                          : '123456789:AAH...'
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="tg-secret" className="block text-xs font-medium text-slate-700">
                      Webhook Secret Token (X-Telegram-Bot-Api-Secret-Token)
                    </label>
                    <input
                      id="tg-secret"
                      type="password"
                      value={telegramWebhookSecret}
                      onChange={(e) => setTelegramWebhookSecret(e.target.value)}
                      placeholder={
                        configDevice.channel_summary?.telegram_secret_set
                          ? '•••• saved (enter to update)'
                          : 'Optional secret header for webhook verification'
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {configDevice.channel_type === 'INSTAGRAM' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <AtSign className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Instagram Messaging API (Meta)</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">HMAC-SHA256 verified</span>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700">Meta Webhook Callback URL</span>
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        aria-label="Instagram webhook callback URL"
                        value={`${origin}/api/webhooks/instagram/${configDevice.gowa_device_id}`}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(`${origin}/api/webhooks/instagram/${configDevice.gowa_device_id}`)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>Copy</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="ig-page-id" className="block text-xs font-medium text-slate-700">
                        Instagram / Page ID
                      </label>
                      <input
                        id="ig-page-id"
                        type="text"
                        value={instagramPageId}
                        onChange={(e) => setInstagramPageId(e.target.value)}
                        placeholder="17841400..."
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="ig-verify" className="block text-xs font-medium text-slate-700">
                        Webhook Verify Token
                      </label>
                      <input
                        id="ig-verify"
                        type="password"
                        value={instagramVerifyToken}
                        onChange={(e) => setInstagramVerifyToken(e.target.value)}
                        placeholder={
                          configDevice.channel_summary?.instagram_verify_token_set
                            ? '•••• saved'
                            : 'Used for GET hub.verify_token'
                        }
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="ig-token" className="block text-xs font-medium text-slate-700">
                      Page Access Token (Graph API v21.0)
                    </label>
                    <input
                      id="ig-token"
                      type="password"
                      value={instagramAccessToken}
                      onChange={(e) => setInstagramAccessToken(e.target.value)}
                      placeholder={
                        configDevice.channel_summary?.has_instagram_token
                          ? '•••• saved in encrypted vault (enter to rotate)'
                          : 'EAAB...'
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="ig-secret" className="block text-xs font-medium text-slate-700">
                      Meta App Secret (X-Hub-Signature-256)
                    </label>
                    <input
                      id="ig-secret"
                      type="password"
                      value={instagramAppSecret}
                      onChange={(e) => setInstagramAppSecret(e.target.value)}
                      placeholder={
                        configDevice.channel_summary?.has_instagram_secret
                          ? '•••• saved (enter to update)'
                          : 'Optional HMAC-SHA256 verification secret'
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {configDevice.channel_type === 'WEB_WIDGET' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Globe className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Embeddable Web Chat UI Settings</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const dev = configDevice;
                        setConfigDevice(null);
                        setWidgetDevice(dev);
                      }}
                      className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer"
                    >
                      Open Live Chat UI
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="web-title" className="block text-xs font-medium text-slate-700">
                        Chat Header Title
                      </label>
                      <input
                        id="web-title"
                        type="text"
                        value={widgetTitle}
                        onChange={(e) => setWidgetTitle(e.target.value)}
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="web-origins" className="block text-xs font-medium text-slate-700">
                        Allowed Origins (CSV or *)
                      </label>
                      <input
                        id="web-origins"
                        type="text"
                        value={allowedOrigins}
                        onChange={(e) => setAllowedOrigins(e.target.value)}
                        placeholder="*, https://mysite.com"
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="web-greeting" className="block text-xs font-medium text-slate-700">
                      Initial Greeting Bubble
                    </label>
                    <input
                      id="web-greeting"
                      type="text"
                      value={widgetGreeting}
                      onChange={(e) => setWidgetGreeting(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-700">Website Embed Tag</span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(buildWebWidgetEmbedSnippet(origin, configDevice.gowa_device_id))
                        }
                        className="text-xs font-semibold text-slate-700 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                      >
                        {copiedUrl ? 'Copied!' : 'Copy <script> tag'}
                      </button>
                    </div>
                    <pre className="mt-1 rounded-lg bg-slate-900 text-slate-100 p-2.5 font-mono text-[11px] overflow-x-auto">
                      {buildWebWidgetEmbedSnippet(origin, configDevice.gowa_device_id)}
                    </pre>
                  </div>
                </div>
              )}

              {/* 1-Click Bot Rule Presets */}
              <div className="pb-5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Sparkles className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    <span>Quick-Start Bot Presets</span>
                  </div>
                  <span className="text-xs text-slate-500">1-click setup</span>
                </div>
                <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {BOT_PRESET_TEMPLATES.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleApplyPreset(preset)}
                      className="text-left rounded-lg border border-slate-200 bg-slate-50 p-2.5 hover:border-emerald-600 hover:bg-emerald-50/40 transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900">{preset.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                        {preset.keyword_rules.length} keyword rules
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Keyword Auto-Reply Rules */}
              <div>
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-900">Keyword Auto-Reply Rules</h4>
                  <span className="text-xs text-slate-500">Available on all plans</span>
                </div>

                <div className="mt-3 space-y-2.5">
                  {keywordRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-900">
                            &quot;{rule.trigger}&quot;
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="text-slate-500">
                            {rule.matchType === 'exact' ? 'Exact match' : 'Contains'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-700 break-words">{rule.reply}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveKeywordRule(rule.id)}
                        aria-label={`Remove keyword rule ${rule.trigger}`}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="mt-3 p-3.5 rounded-lg border border-slate-200 bg-white space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label htmlFor="kw-trigger" className="block text-xs font-medium text-slate-700">
                        Trigger Keyword
                      </label>
                      <input
                        id="kw-trigger"
                        type="text"
                        value={newTrigger}
                        onChange={(e) => setNewTrigger(e.target.value)}
                        placeholder="e.g. pricing"
                        className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="kw-match" className="block text-xs font-medium text-slate-700">
                        Match Type
                      </label>
                      <select
                        id="kw-match"
                        value={newMatchType}
                        onChange={(e) =>
                          setNewMatchType(e.target.value === 'exact' ? 'exact' : 'contains')
                        }
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="contains">Contains</option>
                        <option value="exact">Exact</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="kw-reply" className="block text-xs font-medium text-slate-700">
                      Automated Reply
                    </label>
                    <textarea
                      id="kw-reply"
                      rows={2}
                      value={newReply}
                      onChange={(e) => setNewReply(e.target.value)}
                      placeholder="Reply sent when this keyword matches..."
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddKeywordRule}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Keyword Rule</span>
                  </button>
                </div>
              </div>

              {/* AI Agent System Prompt (Locked on FREE tier) */}
              <div className="pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ai-system-prompt" className="text-sm font-semibold text-slate-900">
                    AI Agent System Prompt
                  </label>
                  {!aiEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfigDevice(null);
                        onOpenPlans();
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-800 underline underline-offset-2 cursor-pointer"
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Request Pro Access</span>
                    </button>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Used across WhatsApp, Telegram, Instagram &amp; Web Chat when no keyword rule matches.{' '}
                  {planCode === 'FREE' ? 'Disabled on Free plan.' : 'Active on your plan.'}
                </p>
                <textarea
                  id="ai-system-prompt"
                  rows={4}
                  disabled={!aiEnabled}
                  value={aiEnabled ? systemPrompt : ''}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder={
                    aiEnabled
                      ? 'You are a helpful support specialist for Acme Corp. Answer shipping and order questions concisely...'
                      : 'Request Pro or Business access (Admin-approved free) to enable AI Agent fallback replies.'
                  }
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed focus:border-emerald-600 focus:outline-none"
                />
              </div>

              {/* Custom Welcome Message (Locked on FREE tier) */}
              <div>
                <label htmlFor="welcome-msg" className="block text-sm font-semibold text-slate-900">
                  Custom Welcome Message
                </label>
                <input
                  id="welcome-msg"
                  type="text"
                  disabled={!aiEnabled}
                  value={aiEnabled ? welcomeMessage : ''}
                  onChange={(e) => setWelcomeMessage(e.target.value)}
                  placeholder={
                    aiEnabled
                      ? 'Hi! Welcome to Acme Support. Ask about pricing or orders anytime.'
                      : 'Locked on Free tier — available in Pro & Business'
                  }
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed focus:border-emerald-600 focus:outline-none"
                />
              </div>

              {/* Interactive Dry-Run Previewer (Zero Quota Consumed) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="dry-run-input" className="text-xs font-semibold text-slate-900">
                    Dry-Run Rule Previewer (Zero Quota Used)
                  </label>
                  <span className="font-mono text-[11px] text-slate-500">
                    Client-side test
                  </span>
                </div>
                <input
                  id="dry-run-input"
                  type="text"
                  value={dryRunMessage}
                  onChange={(e) => setDryRunMessage(e.target.value)}
                  placeholder="Type a sample customer message..."
                  className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                {(() => {
                  const preview = simulateBotDryRun(
                    dryRunMessage,
                    keywordRules,
                    aiEnabled,
                    systemPrompt,
                    welcomeMessage
                  );
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between text-slate-500">
                        <span>
                          Route:{' '}
                          <strong className="font-mono text-slate-900">
                            {preview.route === 'keyword'
                              ? `Keyword ("${preview.matchedTrigger}")`
                              : preview.route === 'ai_agent'
                                ? 'AI Agent'
                                : preview.route === 'welcome'
                                  ? 'Welcome Fallback'
                                  : 'No Match (Skipped)'}
                          </strong>
                        </span>
                        <span
                          className={`font-semibold ${
                            preview.wouldSend ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {preview.wouldSend ? 'Would reply (1 quota)' : '0 quota consumed'}
                        </span>
                      </div>
                      <p className="text-slate-800">{preview.replyText}</p>
                    </div>
                  );
                })()}
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setConfigDevice(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {savingConfig ? 'Saving...' : 'Save Configuration'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
