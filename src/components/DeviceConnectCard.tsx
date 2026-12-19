import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeywordShareLinks } from './KeywordShareLinks';
import {
  AtSign,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
import {
  BUSINESS_MODE_META,
  getFriendlyEmotionLabel,
  getFriendlyMatcherLabel,
  getFriendlyStrategyLabel,
  type BotResponseLanguage,
  type BusinessMode,
} from '../lib/affectiveEngine';
import {
  ASSISTANT_TONE_OPTIONS,
  DEFAULT_ASSISTANT_PERSONA,
  type AssistantTone,
} from '../lib/conversationalAssistant';
import { UI_LANGUAGES, useLocale } from '../lib/LocaleContext';
import { validatePhoneInput, type PhoneValidationResult } from '../lib/phoneNumber';
import { PhoneNumberField } from './PhoneNumberField';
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
  const { t, currency, dialCountry } = useLocale();
  const [creating, setCreating] = useState(false);
  const [selectedChannelType, setSelectedChannelType] = useState<ChannelType>('WHATSAPP_GOWA');
  const [deviceLabel, setDeviceLabel] = useState('');
  const [newBusinessMode, setNewBusinessMode] = useState<BusinessMode>('general');
  const [newAssistantEnabled, setNewAssistantEnabled] = useState(true);
  const [newAssistantName, setNewAssistantName] = useState(DEFAULT_ASSISTANT_PERSONA.assistantName);
  const [newAssistantTone, setNewAssistantTone] = useState<AssistantTone>(DEFAULT_ASSISTANT_PERSONA.tone);
  const [showCreatePrompt, setShowCreatePrompt] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live QR Modal state (WhatsApp GOWA)
  const [qrDevice, setQrDevice] = useState<WhatsAppDevice | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState<string>('QR_READY');
  const [qrMode, setQrMode] = useState<'live' | 'sandbox' | null>(null);
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(120);
  const [refreshingQr, setRefreshingQr] = useState<boolean>(false);
  const [qrModalError, setQrModalError] = useState<string | null>(null);
  const [linkMethod, setLinkMethod] = useState<'qr' | 'code' | null>(null);
  const [pairPhoneInput, setPairPhoneInput] = useState<string>('');
  const [pairPhoneValidation, setPairPhoneValidation] = useState<PhoneValidationResult | null>(null);
  const [pairShowValidation, setPairShowValidation] = useState<boolean>(false);
  const [pairCodeResult, setPairCodeResult] = useState<string | null>(null);
  const [pairSecondsLeft, setPairSecondsLeft] = useState(0);
  const modalGeneration = useRef(0);
  const codeRequest = useRef(false);
  const [requestingCode, setRequestingCode] = useState<boolean>(false);
  const [pairingInProgress, setPairingInProgress] = useState(false);

  // Live Web Chat Widget Tester Modal
  const [widgetDevice, setWidgetDevice] = useState<WhatsAppDevice | null>(null);

  // Bot Configuration Drawer state
  const [configDevice, setConfigDevice] = useState<WhatsAppDevice | null>(null);
  const [botActive, setBotActive] = useState(false);
  const [businessMode, setBusinessMode] = useState<BusinessMode>('general');
  const [responseLanguage, setResponseLanguage] = useState<BotResponseLanguage>('auto');
  const [assistantEnabled, setAssistantEnabled] = useState(true);
  const [assistantName, setAssistantName] = useState(DEFAULT_ASSISTANT_PERSONA.assistantName);
  const [assistantTone, setAssistantTone] = useState<AssistantTone>(DEFAULT_ASSISTANT_PERSONA.tone);
  const [webMic,setWebMic]=useState(false);
  const [voiceMode,setVoiceMode]=useState<NonNullable<ChannelCredentialsConfig['voice_mode']>>('inherit');
  const [interactiveButtons, setInteractiveButtons] = useState(true);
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
  const [dryRunMessage, setDryRunMessage] = useState('bhaiya kimat kya hai?');
  const [showAddRuleForm, setShowAddRuleForm] = useState(false);
  const [showAdvancedConfig, setShowAdvancedConfig] = useState(false);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [syncingStatus, setSyncingStatus] = useState(false);

  const allowAdd = canAddDevice(devices.length, maxDevices);
  const hasWhatsAppDevice = devices.some((d) => (d.channel_type || 'WHATSAPP_GOWA') === 'WHATSAPP_GOWA');

  async function handleSyncStatuses() {
    if (syncingStatus) return;
    setError(null);
    setSyncingStatus(true);
    try {
      await onRefresh();
    } catch {
      setError('Could not refresh WhatsApp connection status.');
    } finally {
      setSyncingStatus(false);
    }
  }

  function openLinkDialog(device: WhatsAppDevice) {
    modalGeneration.current += 1;
    codeRequest.current = false;
    setQrImage(null);
    setQrMode(null);
    setQrStatus('QR_READY');
    setQrModalError(null);
    setPairCodeResult(null);
    setPairPhoneInput('');
    setPairPhoneValidation(null);
    setPairShowValidation(false);
    setPairSecondsLeft(0);
    setRequestingCode(false);
    setRefreshingQr(false);
    setLinkMethod(null);
    setQrSecondsLeft(120);
    setQrDevice(device);
  }

  // Read-only status polling works for either method, including no method selected.
  useEffect(() => {
    if (!qrDevice) return;
    let cancelled = false;
    let polling = false;
    async function pollConnectionStatus() {
      if (!qrDevice || polling || cancelled) return;
      polling = true;
      try {
        const res = await api.getDeviceStatus(qrDevice.id);
        if (cancelled) return;
        setQrStatus(res.status);
        if (res.gowa_mode) setQrMode(res.gowa_mode);
        if (res.status === 'CONNECTED') {
          await onRefresh();
          if (!cancelled) setQrDevice(null);
        }
      } catch {
        // Retry the read-only check; never initiate a login from status polling.
      } finally {
        polling = false;
      }
    }
    void pollConnectionStatus();
    const interval = window.setInterval(pollConnectionStatus, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [qrDevice, onRefresh]);

  // Only a deliberately selected QR view can start or refresh QR pairing.
  useEffect(() => {
    if (!qrDevice || linkMethod !== 'qr') return;
    let cancelled = false;
    let pending = false;
    let retryTimer: number | null = null;
    let nullRetries = 0;

    async function loadQr(forceRefresh = false) {
      if (!qrDevice || pending || cancelled) return;
      pending = true;
      try {
        setRefreshingQr(true);
        const res = await api.getDeviceQr(qrDevice.id, forceRefresh);
        if (cancelled) return;
        setQrImage(res.qr_link);
        setQrStatus(res.status);
        if (res.gowa_mode) setQrMode(res.gowa_mode);
        setQrSecondsLeft(Math.max(1, Number(res.qr_duration || 120)));
        if (res.status === 'CONNECTED') {
          setQrModalError(null);
          await onRefresh();
          if (!cancelled) setQrDevice(null);
          return;
        }
        if (res.qr_link) {
          nullRetries = 0;
          setQrModalError(null);
        } else if (nullRetries < 2) {
          nullRetries += 1;
          setQrModalError(null);
          retryTimer = window.setTimeout(() => {
            if (!cancelled) void loadQr(false);
          }, 2500);
        } else {
          setQrModalError(
            res.qr_error || 'WhatsApp QR code is not ready yet. Click Refresh QR or use Link via Phone.'
          );
        }
      } catch (err) {
        if (!cancelled) setQrModalError(err instanceof ApiError ? err.message : 'Failed to load QR code.');
      } finally {
        pending = false;
        if (!cancelled) setRefreshingQr(false);
      }
    }
    void loadQr();
    const qrRefreshInterval = window.setInterval(() => void loadQr(true), 120_000);
    const countdownInterval = window.setInterval(() => {
      setQrSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.clearInterval(qrRefreshInterval);
      window.clearInterval(countdownInterval);
    };
  }, [qrDevice, linkMethod, onRefresh]);

  useEffect(() => {
    if (!qrDevice || pairSecondsLeft <= 0) return;
    const timer = window.setTimeout(() => setPairSecondsLeft((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [qrDevice, pairSecondsLeft]);

  function openConfigDrawer(device: WhatsAppDevice) {
    setConfigDevice(device);
    setBotActive(device.bot_active);
    setBusinessMode(device.channel_summary?.business_mode || 'general');
    setResponseLanguage(device.channel_summary?.response_language || 'auto');
    setAssistantEnabled(device.channel_summary?.assistant_enabled !== false);
    setAssistantName(device.channel_summary?.assistant_name || DEFAULT_ASSISTANT_PERSONA.assistantName);
    setAssistantTone(device.channel_summary?.assistant_tone || DEFAULT_ASSISTANT_PERSONA.tone);
    setWebMic(device.channel_summary?.web_mic===true);
    const configured=device.channel_summary?.voice_mode;
    setVoiceMode(configured && configured!=='inherit'?configured:'numbered');
    setInteractiveButtons(device.channel_summary?.interactive_buttons !== false);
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
    setShowAddRuleForm((device.keyword_rules || []).length === 0);
    setShowAdvancedConfig(false);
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
      const res = await api.createDevice(label, selectedChannelType, {
        business_mode: newBusinessMode,
        assistant_enabled: newAssistantEnabled,
        assistant_name: newAssistantName.trim() || DEFAULT_ASSISTANT_PERSONA.assistantName,
        assistant_tone: newAssistantTone,
      });
      setDeviceLabel('');
      setNewBusinessMode('general');
      setNewAssistantEnabled(true);
      setNewAssistantName(DEFAULT_ASSISTANT_PERSONA.assistantName);
      setNewAssistantTone(DEFAULT_ASSISTANT_PERSONA.tone);
      setShowCreatePrompt(false);
      await onRefresh();

      if (res.device.channel_type === 'WHATSAPP_GOWA') {
        openLinkDialog(res.device);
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

  async function handleManualRefreshQr() {
    if (!qrDevice || linkMethod !== 'qr' || refreshingQr) return;
    const generation = modalGeneration.current;
    setRefreshingQr(true);
    setQrModalError(null);
    try {
      const res = await api.getDeviceQr(qrDevice.id, true);
      if (modalGeneration.current !== generation) return;
      setQrImage(res.qr_link);
      setQrStatus(res.status);
      if (res.gowa_mode) setQrMode(res.gowa_mode);
      setQrSecondsLeft(Math.max(1, Number(res.qr_duration || 120)));
      if (res.status === 'CONNECTED') {
        await onRefresh();
        setQrDevice(null);
        setQrImage(null);
      } else if (!res.qr_link) {
        setQrModalError(
          res.qr_error || 'WhatsApp QR code is not ready yet. Click Refresh QR or try Link via Phone.'
        );
      }
    } catch (err) {
      if (modalGeneration.current === generation) setQrModalError(err instanceof ApiError ? err.message : 'Failed to refresh QR code.');
    } finally {
      if (modalGeneration.current === generation) setRefreshingQr(false);
    }
  }

  async function handleRequestPairingCode(e: FormEvent) {
    e.preventDefault();
    if (!qrDevice || linkMethod !== 'code' || codeRequest.current || pairSecondsLeft > 0) return;
    const resolvedValidation =
      pairPhoneValidation ||
      validatePhoneInput(pairPhoneInput, dialCountry.countryCode, { required: true });
    if (!resolvedValidation.valid || !resolvedValidation.gowaDigits) {
      setPairShowValidation(true);
      setQrModalError(null);
      return;
    }

    const generation = modalGeneration.current;
    codeRequest.current = true;
    setRequestingCode(true);
    setQrModalError(null);
    setPairCodeResult(null);
    try {
      const res = await api.requestPairingCode(qrDevice.id, resolvedValidation.gowaDigits);
      if (modalGeneration.current !== generation) return;
      setPairCodeResult(res.pair_code);
      setPairSecondsLeft(res.reuse_seconds);
    } catch (err) {
      if (modalGeneration.current === generation) {
        setQrModalError(err instanceof ApiError ? err.message : 'Failed to generate pairing code.');
      }
    } finally {
      if (modalGeneration.current === generation) {
        codeRequest.current = false;
        setRequestingCode(false);
      }
    }
  }

  async function handleSimulatePair() {
    if (!qrDevice) return;
    setPairingInProgress(true);
    setQrModalError(null);
    try {
      await api.simulatePairDevice(qrDevice.id);
      await onRefresh();
      setQrDevice(null);
      setQrImage(null);
    } catch (err) {
      if (err instanceof ApiError) {
        setQrModalError(err.message);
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
      const channelCredentials: Partial<ChannelCredentialsConfig> = {
        business_mode: businessMode,
        response_language: responseLanguage,
        interactive_buttons: interactiveButtons,
        assistant_enabled: assistantEnabled,
        assistant_name: assistantName.trim() || DEFAULT_ASSISTANT_PERSONA.assistantName,
        assistant_tone: assistantTone,
        ...(configDevice.channel_type==='WHATSAPP_GOWA'?{voice_mode:voiceMode,web_mic:webMic}:{}),
      };
      if (configDevice.channel_type === 'TELEGRAM') {
        if (telegramBotToken.trim()) {
          channelCredentials.telegram_bot_token = telegramBotToken.trim();
        }
        if (telegramWebhookSecret.trim()) {
          channelCredentials.telegram_webhook_secret = telegramWebhookSecret.trim();
        }
      } else if (configDevice.channel_type === 'INSTAGRAM') {
        channelCredentials.instagram_page_id = instagramPageId.trim();
        if (instagramAccessToken.trim()) {
          channelCredentials.instagram_access_token = instagramAccessToken.trim();
        }
        if (instagramVerifyToken.trim()) {
          channelCredentials.instagram_verify_token = instagramVerifyToken.trim();
        }
        if (instagramAppSecret.trim()) {
          channelCredentials.instagram_app_secret = instagramAppSecret.trim();
        }
      } else if (configDevice.channel_type === 'WEB_WIDGET') {
        channelCredentials.widget_title = widgetTitle.trim() || 'RelayWA Support';
        channelCredentials.widget_greeting =
          widgetGreeting.trim() || 'Hi! How can we help you today?';
        channelCredentials.allowed_origins = allowedOrigins.trim() || '*';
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
      <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
            {t('channels_title')}
          </h2>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
            {t('channels_subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
          {!allowAdd && (
            <button
              type="button"
              onClick={onOpenPlans}
              className="min-h-[36px] sm:min-h-0 text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 whitespace-nowrap cursor-pointer order-3 sm:order-1"
            >
              {t('channels_upgrade_slots')}
            </button>
          )}
          {hasWhatsAppDevice && (
            <button
              type="button"
              disabled={syncingStatus || loading}
              onClick={() => void handleSyncStatuses()}
              aria-label="Sync WhatsApp connection status"
              className="min-h-[44px] sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingStatus ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{syncingStatus ? 'Syncing...' : 'Sync Status'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={!allowAdd}
            title={
              allowAdd
                ? t('channels_add_btn')
                : `${devices.length}/${maxDevices}`
            }
            onClick={() => {
              setError(null);
              setShowCreatePrompt((prev) => !prev);
            }}
            className="min-h-[44px] sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t('channels_add_btn')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mx-4 sm:mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {showCreatePrompt && allowAdd && (
        <form
          onSubmit={handleCreateDevice}
          className="mx-4 sm:mx-6 mt-4 sm:mt-5 p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-4"
        >
          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
              {t('channels_step_1')}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="new-device-label" className="block text-xs font-medium text-slate-700">
                {t('channels_step_2')}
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
                className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="new-business-mode" className="block text-xs font-medium text-slate-700">
                Type of Business
              </label>
              <select
                id="new-business-mode"
                value={newBusinessMode}
                onChange={(e) => setNewBusinessMode(e.target.value as BusinessMode)}
                className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              >
                {(Object.keys(BUSINESS_MODE_META) as BusinessMode[]).map((modeKey) => (
                  <option key={modeKey} value={modeKey}>
                    {BUSINESS_MODE_META[modeKey].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <label htmlFor="new-assistant-enabled" className="flex items-start gap-2.5 cursor-pointer">
                <input
                  id="new-assistant-enabled"
                  type="checkbox"
                  checked={newAssistantEnabled}
                  onChange={(e) => setNewAssistantEnabled(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span>
                  <span className="block text-xs font-semibold text-slate-900">
                    Add Conversational Assistant
                  </span>
                  <span className="block text-xs text-slate-500">
                    Replies warmly to greetings, wishes & everyday chats in English and Hinglish without repeating messages.
                  </span>
                </span>
              </label>
            </div>

            {newAssistantEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label htmlFor="new-assistant-name" className="block text-xs font-medium text-slate-700">
                    Assistant Name
                  </label>
                  <input
                    id="new-assistant-name"
                    type="text"
                    maxLength={40}
                    value={newAssistantName}
                    onChange={(e) => setNewAssistantName(e.target.value)}
                    placeholder={DEFAULT_ASSISTANT_PERSONA.assistantName}
                    className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="new-assistant-tone" className="block text-xs font-medium text-slate-700">
                    Assistant Style
                  </label>
                  <select
                    id="new-assistant-tone"
                    value={newAssistantTone}
                    onChange={(e) => setNewAssistantTone(e.target.value as AssistantTone)}
                    className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    {ASSISTANT_TONE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreatePrompt(false)}
              className="min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {t('channels_cancel')}
            </button>
            <button
              type="submit"
              disabled={creating}
              className="min-h-[44px] sm:min-h-0 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {creating
                ? '...'
                : selectedChannelType === 'WHATSAPP_GOWA'
                  ? 'Show QR Code'
                  : selectedChannelType === 'WEB_WIDGET'
                    ? 'Create Website Chat'
                    : `Add ${CHANNEL_META[selectedChannelType].shortLabel}`}
            </button>
          </div>
        </form>
      )}

      {/* Channel List */}
      <div className="sm:p-6">
        {loading ? (
          <div className="p-4 sm:p-0 space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-24 rounded-lg border border-slate-200 bg-slate-50 animate-pulse" />
            ))}
          </div>
        ) : devices.length === 0 ? (
          <div className="m-4 sm:m-0 py-10 px-4 text-center border border-dashed border-slate-300 rounded-xl">
            <Smartphone className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-semibold text-slate-900">
              {t('channels_empty_title')}
            </h3>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              {t('channels_empty_desc')}
            </p>
            <button
              type="button"
              onClick={() => setShowCreatePrompt(true)}
              className="mt-4 min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t('channels_add_btn')}</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 sm:border sm:border-slate-200 sm:rounded-xl overflow-hidden">
            {devices.map((device) => {
              const isConnected = device.connection_status === 'CONNECTED';
              const isQrReady = device.connection_status === 'QR_READY';
              const channelMeta = CHANNEL_META[device.channel_type || 'WHATSAPP_GOWA'];
              const modeInfo =
                BUSINESS_MODE_META[device.channel_summary?.business_mode || 'general'];
              const langPref = device.channel_summary?.response_language || 'auto';
              const rowAssistantOn = device.channel_summary?.assistant_enabled !== false;
              const rowAssistantName =
                device.channel_summary?.assistant_name || DEFAULT_ASSISTANT_PERSONA.assistantName;

              const connectionDescriptor =
                device.channel_type === 'WEB_WIDGET'
                  ? device.channel_summary?.widget_title || 'Website Chat Ready'
                  : device.channel_type === 'TELEGRAM'
                    ? device.channel_summary?.has_telegram_token
                      ? 'Telegram Connected'
                      : 'Needs Telegram Bot Key'
                    : device.channel_type === 'INSTAGRAM'
                      ? device.channel_summary?.has_instagram_token
                        ? `Instagram Page ${device.channel_summary.instagram_page_id || 'Linked'}`
                        : 'Needs Instagram Page Key'
                      : device.phone_number || 'Ready to link phone';

              return (
                <div
                  key={device.id}
                  className="px-4 py-4 sm:p-5 bg-white flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5 sm:gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center justify-between sm:justify-start gap-2.5 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 shrink-0">
                          <ChannelIcon type={device.channel_type || 'WHATSAPP_GOWA'} className="h-3.5 w-3.5 text-slate-500" />
                          <span>{channelMeta.shortLabel}</span>
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono text-sm font-semibold text-slate-900 truncate">
                          {device.gowa_device_id}
                        </span>
                      </div>
                      <span aria-hidden="true" className="hidden sm:inline text-slate-300">·</span>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${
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
                              : (device.channel_type || 'WHATSAPP_GOWA') === 'WHATSAPP_GOWA'
                                ? 'Disconnected'
                                : 'Setup Pending'}
                        </span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                      <span className="font-mono tabular-nums">{connectionDescriptor}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {device.keyword_rules.length} rules
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{modeInfo.label}</span>
                      <span aria-hidden="true">·</span>
                      <span className={rowAssistantOn ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                        {rowAssistantOn ? `Assistant: ${rowAssistantName}` : 'Assistant Off'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {langPref === 'auto' ? 'Auto-Lang' : langPref}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-2.5 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={device.bot_active}
                      aria-label={`Toggle bot automation for ${device.gowa_device_id}`}
                      onClick={() => handleToggleBotQuick(device)}
                      className={`min-h-[44px] sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        device.bot_active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <span>{device.bot_active ? t('channels_bot_on') : t('channels_bot_off')}</span>
                    </button>

                    {device.channel_type === 'WHATSAPP_GOWA' && !isConnected && (
                      <button
                        type="button"
                        onClick={() => openLinkDialog(device)}
                        className="min-h-[44px] sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
                      >
                        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('channels_scan_qr')}</span>
                      </button>
                    )}

                    {device.channel_type === 'WEB_WIDGET' && (
                      <button
                        type="button"
                        onClick={() => setWidgetDevice(device)}
                        className="min-h-[44px] sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('channels_test_web_chat')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openConfigDrawer(device)}
                      className="min-h-[44px] sm:min-h-0 flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                    >
                      <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('channels_configure_bot')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={deletingId === device.id}
                      onClick={() => handleDeleteDevice(device)}
                      aria-label={`Remove channel ${device.gowa_device_id}`}
                      className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center rounded-lg border border-slate-200 p-2 sm:p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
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

      {/* Live QR Code & Pairing Code Modal (WhatsApp GOWA) */}
      {qrDevice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-0 sm:p-4"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl p-5 sm:p-6 pt-2.5 sm:pt-6 safe-bottom max-h-[92dvh] overflow-y-auto">
            <div className="sm:hidden w-10 h-1 bg-slate-300 rounded-full mx-auto mb-3" aria-hidden="true" />
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="qr-modal-title" className="font-display text-lg font-bold text-slate-900">
                  Link Your WhatsApp Phone
                </h3>
                <p className="mt-1 text-xs text-slate-600 font-mono">
                  {qrDevice.gowa_device_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { modalGeneration.current += 1; setQrDevice(null); }}
                aria-label="Close QR scanner"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {linkMethod !== null && (
              <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  disabled={linkMethod === 'qr' || requestingCode || pairSecondsLeft > 0 || refreshingQr}
                  onClick={() => {
                    setLinkMethod('qr');
                    setQrImage(null);
                    setQrModalError(null);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    linkMethod === 'qr'
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Scan QR Code
                </button>
                <button
                  type="button"
                  disabled={linkMethod === 'code' || refreshingQr}
                  onClick={() => {
                    setLinkMethod('code');
                    setQrModalError(null);
                  }}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    linkMethod === 'code'
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Link via Phone
                </button>
              </div>
            )}

            {qrModalError && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                {qrModalError}
              </div>
            )}

            {linkMethod === null ? (
              <div className="mt-4 space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setLinkMethod('qr');
                    setQrImage(null);
                    setQrModalError(null);
                  }}
                  className="w-full text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-emerald-600 hover:bg-emerald-50/40 transition-colors cursor-pointer flex items-start gap-3"
                >
                  <QrCode className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Scan QR Code</div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      Fastest setup — point WhatsApp → Linked Devices at the QR on screen.
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setLinkMethod('code');
                    setQrModalError(null);
                  }}
                  className="w-full text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-emerald-600 hover:bg-emerald-50/40 transition-colors cursor-pointer flex items-start gap-3"
                >
                  <Smartphone className="h-5 w-5 text-slate-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Link with Phone Number ({dialCountry.flag} +{dialCountry.dialCode})
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      No camera needed — enter your mobile number to get an 8-character pairing code.
                    </div>
                  </div>
                </button>

                <p className="text-[11px] text-slate-500 pt-1">
                  Pick one method per attempt. If switching from QR to phone code, allow ~3 minutes after the last QR refresh.
                </p>
              </div>
            ) : linkMethod === 'qr' ? (
              <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-6">
                {qrImage ? (
                  <img
                    src={qrImage}
                    alt={`WhatsApp QR code for ${qrDevice.gowa_device_id}`}
                    referrerPolicy="no-referrer"
                    className="h-52 w-52 rounded-lg border border-slate-200 bg-white p-2 object-contain"
                  />
                ) : qrModalError && !refreshingQr ? (
                  <div className="h-52 w-52 flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-4 text-center text-slate-500">
                    <QrCode className="h-7 w-7 text-slate-400" aria-hidden="true" />
                    <span className="mt-2 text-xs font-medium text-slate-700">QR not received yet</span>
                    <span className="mt-1 text-[11px] text-slate-500">Click Refresh QR below or switch to Link via Phone.</span>
                  </div>
                ) : (
                  <div className="h-52 w-52 flex flex-col items-center justify-center text-slate-500">
                    <RefreshCw className="h-6 w-6 animate-spin text-emerald-600" aria-hidden="true" />
                    <span className="mt-2 text-xs">Preparing QR code...</span>
                  </div>
                )}

                <div className="mt-4 flex items-center justify-center gap-3 text-xs">
                  <span className="text-slate-500 font-mono tabular-nums">
                    Refreshes in {Math.floor(qrSecondsLeft / 60)}:
                    {String(qrSecondsLeft % 60).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    disabled={refreshingQr}
                    onClick={() => void handleManualRefreshQr()}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${refreshingQr ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Refresh QR</span>
                  </button>
                </div>

                <p className="mt-3 text-xs text-slate-600 text-center">
                  Open WhatsApp → <strong>Linked Devices</strong> → scan once ({qrStatus === 'CONNECTED' ? 'Connected' : 'Waiting'}).
                </p>
              </div>
            ) : (
              <form
                onSubmit={handleRequestPairingCode}
                noValidate
                className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-4"
              >
                <PhoneNumberField
                  id="whatsapp-pair-phone"
                  label="WhatsApp Mobile Number"
                  required
                  disabled={requestingCode || pairSecondsLeft > 0}
                  value={pairPhoneInput}
                  forceShowValidation={pairShowValidation}
                  onChange={(raw, val) => {
                    setPairPhoneInput(raw);
                    setPairPhoneValidation(val);
                    if (qrModalError) setQrModalError(null);
                  }}
                />

                <button
                  type="submit"
                  disabled={requestingCode || pairSecondsLeft > 0}
                  className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {requestingCode
                    ? 'Generating Code...'
                    : pairSecondsLeft > 0
                      ? `Retry available in ${pairSecondsLeft}s`
                      : 'Get Pairing Code'}
                </button>

                {pairCodeResult && pairSecondsLeft > 0 && (
                  <div className="rounded-lg border border-emerald-200 bg-white p-4 text-center">
                    <div className="text-[11px] font-medium text-slate-500">
                      Enter this code in WhatsApp → Linked Devices → Link with phone number.
                    </div>
                    <div className="mt-1.5 font-mono text-2xl font-bold tracking-widest text-emerald-700">
                      {pairCodeResult}
                    </div>
                  </div>
                )}
              </form>
            )}

            {qrMode === 'sandbox' && (
              <div className="mt-4 pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  Demo phone link ready
                </span>
                <button
                  type="button"
                  disabled={pairingInProgress}
                  onClick={handleSimulatePair}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {pairingInProgress ? 'Connecting...' : 'Test Instant Link'}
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
          <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden safe-top safe-bottom">
            <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 id="config-drawer-title" className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                  {CHANNEL_META[configDevice.channel_type || 'WHATSAPP_GOWA'].label} Configuration
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5 truncate">
                  {configDevice.gowa_device_id} ·{' '}
                  {configDevice.phone_number ||
                    CHANNEL_META[configDevice.channel_type || 'WHATSAPP_GOWA'].shortLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfigDevice(null)}
                aria-label="Close bot configuration"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 sm:space-y-6">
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
                  <div className="text-sm font-semibold text-slate-900">{t('config_master_switch')}</div>
                  <div className="text-xs text-slate-600">
                    {t('config_master_switch_desc')}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={botActive}
                  aria-label={t('config_master_switch')}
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
                <div className="pb-5 border-b border-slate-200 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Send className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Telegram Bot Connection</span>
                    </div>
                    <span className="text-[11px] font-medium text-emerald-700">Safely Encrypted</span>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700">Auto-Reply Link</span>
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        aria-label="Telegram auto-reply link"
                        value={`${origin}/api/webhooks/telegram/${configDevice.gowa_device_id}`}
                        className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(`${origin}/api/webhooks/telegram/${configDevice.gowa_device_id}`)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                      >
                        {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        disabled={syncingTelegram}
                        onClick={handleSyncTelegramWebhook}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{syncingTelegram ? 'Connecting...' : 'Connect'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="tg-token" className="block text-xs font-medium text-slate-700">
                        Bot Token (from @BotFather)
                      </label>
                      <input
                        id="tg-token"
                        type="password"
                        value={telegramBotToken}
                        onChange={(e) => setTelegramBotToken(e.target.value)}
                        placeholder={
                          configDevice.channel_summary?.has_telegram_token
                            ? '•••• saved safely (type to update)'
                            : 'Paste your Telegram bot key'
                        }
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="tg-secret" className="block text-xs font-medium text-slate-700">
                        Secret Passphrase (Optional)
                      </label>
                      <input
                        id="tg-secret"
                        type="password"
                        value={telegramWebhookSecret}
                        onChange={(e) => setTelegramWebhookSecret(e.target.value)}
                        placeholder={
                          configDevice.channel_summary?.telegram_secret_set
                            ? '•••• saved (type to update)'
                            : 'Optional passphrase'
                        }
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {configDevice.channel_type === 'INSTAGRAM' && (
                <div className="pb-5 border-b border-slate-200 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <AtSign className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Instagram Messages Setup</span>
                    </div>
                    <span className="text-[11px] font-medium text-emerald-700">Verified &amp; Safe</span>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700">Meta Webhook Callback URL</span>
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        aria-label="Instagram webhook callback URL"
                        value={`${origin}/api/webhooks/instagram/${configDevice.gowa_device_id}`}
                        className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(`${origin}/api/webhooks/instagram/${configDevice.gowa_device_id}`)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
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
                        Verification Passphrase
                      </label>
                      <input
                        id="ig-verify"
                        type="password"
                        value={instagramVerifyToken}
                        onChange={(e) => setInstagramVerifyToken(e.target.value)}
                        placeholder={
                          configDevice.channel_summary?.instagram_verify_token_set
                            ? '•••• saved'
                            : 'Choose any short passphrase'
                        }
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="ig-token" className="block text-xs font-medium text-slate-700">
                        Instagram Page Key
                      </label>
                      <input
                        id="ig-token"
                        type="password"
                        value={instagramAccessToken}
                        onChange={(e) => setInstagramAccessToken(e.target.value)}
                        placeholder={
                          configDevice.channel_summary?.has_instagram_token
                            ? '•••• saved (type to update)'
                            : 'Paste page access key'
                        }
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="ig-secret" className="block text-xs font-medium text-slate-700">
                        App Secret (Optional)
                      </label>
                      <input
                        id="ig-secret"
                        type="password"
                        value={instagramAppSecret}
                        onChange={(e) => setInstagramAppSecret(e.target.value)}
                        placeholder={
                          configDevice.channel_summary?.has_instagram_secret
                            ? '•••• saved'
                            : 'Optional secret from Meta'
                        }
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {configDevice.channel_type === 'WEB_WIDGET' && (
                <div className="pb-5 border-b border-slate-200 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Globe className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Website Chat Box Settings</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const dev = configDevice;
                        setConfigDevice(null);
                        setWidgetDevice(dev);
                      }}
                      className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 whitespace-nowrap cursor-pointer"
                    >
                      Open Live Chat
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="web-title" className="block text-xs font-medium text-slate-700">
                        Chat Box Title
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
                        Approved Websites (* for any site)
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
                      Opening Greeting Message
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
                      <span className="text-xs font-medium text-slate-700">Embed Script</span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(buildWebWidgetEmbedSnippet(origin, configDevice.gowa_device_id))
                        }
                        className="text-xs font-semibold text-slate-700 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap cursor-pointer"
                      >
                        {copiedUrl ? 'Copied!' : 'Copy Website Code'}
                      </button>
                    </div>
                    <pre className="mt-1 rounded-lg bg-slate-900 text-slate-100 p-2.5 font-mono text-[11px] overflow-x-auto">
                      {buildWebWidgetEmbedSnippet(origin, configDevice.gowa_device_id)}
                    </pre>
                  </div>
                </div>
              )}

              {/* Primary Setup: Business Style, Reply Language & 1-Click Starter Packs */}
              <div className="pb-5 border-b border-slate-200 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="cfg-business-mode" className="block text-xs font-semibold text-slate-900">
                      {t('config_business_mode')}
                    </label>
                    <select
                      id="cfg-business-mode"
                      value={businessMode}
                      onChange={(e) => setBusinessMode(e.target.value as BusinessMode)}
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {(Object.keys(BUSINESS_MODE_META) as BusinessMode[]).map((modeKey) => (
                        <option key={modeKey} value={modeKey}>
                          {BUSINESS_MODE_META[modeKey].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="cfg-bot-language" className="block text-xs font-semibold text-slate-900">
                      {t('config_bot_language')}
                    </label>
                    <select
                      id="cfg-bot-language"
                      value={responseLanguage}
                      onChange={(e) => setResponseLanguage(e.target.value as BotResponseLanguage)}
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      <option value="auto">Auto-Detect (Hinglish, Hindi, EN, ES, FR...)</option>
                      {UI_LANGUAGES.map((opt) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.nativeLabel} ({opt.englishLabel})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <label htmlFor="cfg-assistant-enabled" className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        id="cfg-assistant-enabled"
                        type="checkbox"
                        checked={assistantEnabled}
                        onChange={(e) => setAssistantEnabled(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                      />
                      <span>
                        <span className="block text-xs font-semibold text-slate-900">
                          Conversational Assistant Auto-Reply
                        </span>
                        <span className="block text-[11px] text-slate-600">
                          Uses natural, non-repeating English & Hinglish replies for greetings, wishes, and quick-reply buttons.
                        </span>
                      </span>
                    </label>
                  </div>

                  {assistantEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label htmlFor="cfg-assistant-name" className="block text-xs font-medium text-slate-700">
                          Assistant Name
                        </label>
                        <input
                          id="cfg-assistant-name"
                          type="text"
                          maxLength={40}
                          value={assistantName}
                          onChange={(e) => setAssistantName(e.target.value)}
                          placeholder={DEFAULT_ASSISTANT_PERSONA.assistantName}
                          className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="cfg-assistant-tone" className="block text-xs font-medium text-slate-700">
                          Assistant Style
                        </label>
                        <select
                          id="cfg-assistant-tone"
                          value={assistantTone}
                          onChange={(e) => setAssistantTone(e.target.value as AssistantTone)}
                          className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                        >
                          {ASSISTANT_TONE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      <span>{t('config_presets_title')}</span>
                    </div>
                    <span className="text-[11px] text-slate-500">1-click fill</span>
                  </div>
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {BOT_PRESET_TEMPLATES.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleApplyPreset(preset)}
                        className="text-left rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 hover:border-emerald-600 hover:bg-emerald-50/40 transition-colors cursor-pointer"
                      >
                        <div className="text-xs font-semibold text-slate-900">{preset.name}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {preset.keyword_rules.length} rules
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Instant Keyword Replies */}
              <div className="pb-5 border-b border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">{t('config_rules_title')}</h4>
                    <p className="text-xs text-slate-500">{t('config_rules_all_plans')}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddRuleForm((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{showAddRuleForm ? 'Hide Form' : t('config_add_rule')}</span>
                  </button>
                </div>

                {keywordRules.length > 0 && (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                    {keywordRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="px-3.5 py-2.5 bg-white flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-slate-900">
                              &quot;{rule.trigger}&quot;
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-slate-500">
                              {rule.matchType === 'exact' ? 'Exact' : 'Smart match'}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-700 break-words">{rule.reply}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveKeywordRule(rule.id)}
                          aria-label={`Remove keyword rule ${rule.trigger}`}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {showAddRuleForm && (
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-7">
                        <label htmlFor="kw-trigger" className="block text-xs font-medium text-slate-700">
                          {t('config_trigger_label')}
                        </label>
                        <input
                          id="kw-trigger"
                          type="text"
                          value={newTrigger}
                          onChange={(e) => setNewTrigger(e.target.value)}
                          placeholder="e.g. pricing"
                          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label htmlFor="kw-match" className="block text-xs font-medium text-slate-700">
                          {t('config_match_type')}
                        </label>
                        <select
                          id="kw-match"
                          value={newMatchType}
                          onChange={(e) =>
                            setNewMatchType(e.target.value === 'exact' ? 'exact' : 'contains')
                          }
                          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                        >
                          <option value="contains">Smart Match (Typos &amp; Hinglish)</option>
                          <option value="exact">Exact Words Only</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="kw-reply" className="block text-xs font-medium text-slate-700">
                        {t('config_reply_label')}
                      </label>
                      <textarea
                        id="kw-reply"
                        rows={2}
                        value={newReply}
                        onChange={(e) => setNewReply(e.target.value)}
                        placeholder="Reply sent when this keyword matches..."
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAddKeywordRule}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('config_add_rule')}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Clean Live Preview Simulator (Zero Quota Consumed) */}
              <div className="space-y-3">
                <label htmlFor="dry-run-input" className="block text-sm font-semibold text-slate-900">
                  {t('config_dry_run_title')}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'bhaiya kimat kya hai?',
                    'mera order #ORD-1042 kaha hai bahut late ho gaya!!',
                    'hi bhaiya pricing aur hours batao',
                    'precio por favor',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setDryRunMessage(sample)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-emerald-600 hover:text-emerald-800 cursor-pointer"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
                <input
                  id="dry-run-input"
                  type="text"
                  value={dryRunMessage}
                  onChange={(e) => setDryRunMessage(e.target.value)}
                  placeholder={t('config_dry_run_placeholder')}
                  className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                {(() => {
                  const preview = simulateBotDryRun(
                    dryRunMessage,
                    keywordRules,
                    aiEnabled,
                    systemPrompt,
                    welcomeMessage,
                    {
                      businessMode,
                      responseLanguage,
                      interactiveButtonsEnabled: interactiveButtons,
                      regionalCurrency: currency,
                      allowDefaultReply: configDevice?.channel_type === 'WHATSAPP_GOWA',
                    }
                  );
                  return (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
                        <span>
                          Answered by:{' '}
                          <strong className="text-slate-900">
                            {preview.route === 'keyword'
                              ? `Keyword ("${preview.matchedTrigger}")`
                              : preview.route === 'ai_agent'
                                ? 'Smart AI Assistant'
                                : preview.route === 'welcome'
                                  ? welcomeMessage.trim() ? 'Welcome Greeting' : 'Smart Assistant'
                                  : 'Preview'}
                          </strong>
                        </span>
                        <span
                          className={`font-semibold ${
                            preview.wouldSend ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {!botActive ? 'Paused — preview only' : preview.wouldSend ? t('dry_run_would_reply') : t('dry_run_zero_quota')}
                        </span>
                      </div>

                      <p className="text-slate-800 bg-white border border-slate-200 rounded-md p-3 leading-relaxed whitespace-pre-wrap">
                        {preview.replyText}
                      </p>

                      {preview.analysis && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                          <span>
                            {preview.analysis.detectedLanguageLabel} · {getFriendlyEmotionLabel(preview.analysis.emotion)}
                          </span>
                          <span>·</span>
                          <span>
                            {getFriendlyMatcherLabel(
                              preview.analysis.matchAlgorithm,
                              preview.analysis.matchConfidence
                            )}
                          </span>
                          {preview.analysis.entities?.orderId && (
                            <>
                              <span>·</span>
                              <span className="font-semibold text-emerald-700">
                                Order #{preview.analysis.entities.orderId}
                              </span>
                            </>
                          )}
                        </div>
                      )}

                      {preview.interactiveOptions && preview.interactiveOptions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {preview.interactiveOptions.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setDryRunMessage(opt.payload)}
                              className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap cursor-pointer"
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Progressive Disclosure: Voice Notes, Shareable Links, Quick-Buttons & AI Personality */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <button
                  type="button"
                  aria-expanded={showAdvancedConfig}
                  onClick={() => setShowAdvancedConfig((prev) => !prev)}
                  className="w-full px-4 py-3 bg-slate-50 flex items-center justify-between gap-3 text-left hover:bg-slate-100/70 transition-colors cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      More Options: AI Personality, Quick Buttons{configDevice.channel_type === 'WHATSAPP_GOWA' ? ', Voice Notes & Share Links' : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Quick buttons {interactiveButtons ? 'ON' : 'OFF'}
                      {configDevice.channel_type === 'WHATSAPP_GOWA' ? ` · Voice notes: ${voiceMode}` : ''}
                      {aiEnabled ? ' · Custom AI prompt enabled' : ' · Upgrade to Pro for custom AI instructions'}
                    </div>
                  </div>
                  {showAdvancedConfig ? (
                    <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                  )}
                </button>

                {showAdvancedConfig && (
                  <div className="p-4 border-t border-slate-200 space-y-5 bg-white">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{t('config_interactive_chips')}</div>
                        <div className="text-[11px] text-slate-600">
                          {configDevice.channel_type === 'WHATSAPP_GOWA'
                            ? 'Adds tap-to-reply buttons when supported by the customer WhatsApp client.'
                            : t('config_interactive_chips_desc')}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={interactiveButtons}
                        aria-label={t('config_interactive_chips')}
                        onClick={() => setInteractiveButtons((prev) => !prev)}
                        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                          interactiveButtons ? 'bg-emerald-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white transition-transform ${
                            interactiveButtons ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {configDevice.channel_type === 'WHATSAPP_GOWA' && (
                      <fieldset className="space-y-2 pt-4 border-t border-slate-200">
                        <legend className="text-xs font-semibold text-slate-900">WhatsApp voice notes</legend>
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            role="switch"
                            checked={voiceMode === 'vosk'}
                            onChange={(e) => setVoiceMode(e.target.checked ? 'vosk' : 'numbered')}
                          />
                          Use offline speech recognition (Vosk)
                        </label>
                        {voiceMode === 'vosk' ? (
                          <p className="text-[11px] text-slate-600">
                            Requires the optional server voice service. If disabled on the server, customers receive a numbered menu.
                          </p>
                        ) : (
                          <label className="block text-xs text-slate-700">
                            Voice note response
                            <select
                              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              value={voiceMode}
                              onChange={(e) => setVoiceMode(e.target.value as typeof voiceMode)}
                            >
                              <option value="numbered">Numbered menu · no speech model</option>
                              <option value="keyboard">Keyboard microphone guidance · no speech model</option>
                              <option value="buttons">Quick replies · experimental</option>
                              <option value="list">List menu · experimental</option>
                              <option value="off">Ignore voice notes</option>
                            </select>
                          </label>
                        )}
                        {voiceMode === 'keyboard' && (
                          <p className="text-[11px] text-slate-600">
                            Reply with keyboard dictation instructions and saved keyword links.
                          </p>
                        )}
                        {voiceMode === 'numbered' && (
                          <>
                            <p className="text-[11px] text-slate-600">
                              The first nine keywords become numbered choices for 10 minutes.
                            </p>
                            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={webMic}
                                onChange={(e) => setWebMic(e.target.checked)}
                              />
                              Include optional browser microphone link
                            </label>
                          </>
                        )}
                      </fieldset>
                    )}

                    {configDevice.channel_type === 'WHATSAPP_GOWA' && (
                      <div className="pt-4 border-t border-slate-200">
                        <KeywordShareLinks
                          key={configDevice.id}
                          phone={configDevice.connection_status === 'CONNECTED' ? configDevice.phone_number : undefined}
                          rules={configDevice.keyword_rules || []}
                        />
                      </div>
                    )}

                    {/* AI Agent System Prompt & Welcome Greeting */}
                    <div className="pt-4 border-t border-slate-200 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="ai-system-prompt" className="text-xs font-semibold text-slate-900">
                          {t('config_ai_prompt_label')}
                        </label>
                        {!aiEnabled && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfigDevice(null);
                              onOpenPlans();
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-800 underline underline-offset-2 whitespace-nowrap cursor-pointer"
                          >
                            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t('plans_request_access', { plan: 'Pro' })}</span>
                          </button>
                        )}
                      </div>
                      <textarea
                        id="ai-system-prompt"
                        rows={3}
                        disabled={!aiEnabled}
                        value={aiEnabled ? systemPrompt : ''}
                        onChange={(e) => setSystemPrompt(e.target.value)}
                        placeholder={
                          aiEnabled
                            ? 'You are a helpful support specialist for Acme Corp...'
                            : 'Request Pro or Business access (Admin-approved free) to enable custom AI instructions.'
                        }
                        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed focus:border-emerald-600 focus:outline-none"
                      />

                      <div>
                        <label htmlFor="welcome-msg" className="block text-xs font-semibold text-slate-900">
                          {t('config_welcome_label')}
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
                          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed focus:border-emerald-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-200 grid grid-cols-2 sm:flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setConfigDevice(null)}
                  className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t('channels_cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="min-h-[44px] rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  {savingConfig ? t('config_saving') : t('config_save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
