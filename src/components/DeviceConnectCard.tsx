import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Lock,
  Plus,
  QrCode,
  RefreshCw,
  Settings2,
  Smartphone,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { ApiError, api, type WhatsAppDevice } from '../lib/api';
import { canAddDevice, type KeywordRule, type PlanCode } from '../lib/quotaRules';
import {
  BOT_PRESET_TEMPLATES,
  simulateBotDryRun,
  type BotPresetTemplate,
} from '../lib/botTemplates';

interface DeviceConnectCardProps {
  devices: WhatsAppDevice[];
  maxDevices: number;
  planCode: PlanCode;
  aiEnabled: boolean;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenPlans: () => void;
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
  const [deviceLabel, setDeviceLabel] = useState('');
  const [showCreatePrompt, setShowCreatePrompt] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live QR Modal state
  const [qrDevice, setQrDevice] = useState<WhatsAppDevice | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState<string>('QR_READY');
  const [qrMode, setQrMode] = useState<'live' | 'sandbox'>('sandbox');
  const [pairingInProgress, setPairingInProgress] = useState(false);

  // Bot Configuration Drawer state
  const [configDevice, setConfigDevice] = useState<WhatsAppDevice | null>(null);
  const [botActive, setBotActive] = useState(false);
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [keywordRules, setKeywordRules] = useState<KeywordRule[]>([]);
  const [newTrigger, setNewTrigger] = useState('');
  const [newReply, setNewReply] = useState('');
  const [newMatchType, setNewMatchType] = useState<'contains' | 'exact'>('contains');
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
    setConfigError(null);
    setConfigSuccess(null);
  }

  async function handleCreateDevice(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const label = deviceLabel.trim() || 'support';
      const res = await api.createDevice(label);
      setDeviceLabel('');
      setShowCreatePrompt(false);
      await onRefresh();
      setQrDevice(res.device);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not register new WhatsApp device.');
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

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    if (!configDevice) return;
    setConfigError(null);
    setConfigSuccess(null);
    setSavingConfig(true);
    try {
      const res = await api.updateDeviceConfig(configDevice.id, {
        bot_active: botActive,
        welcome_message: aiEnabled ? welcomeMessage : '',
        system_prompt: aiEnabled ? systemPrompt : '',
        keyword_rules: keywordRules,
      });
      setConfigDevice(res.device);
      await onRefresh();
      setConfigSuccess('Bot configuration saved and synced for n8n routing.');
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
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      }
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section aria-label="WhatsApp devices and bot rules" className="bg-white border border-slate-200 rounded-xl">
      <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            WhatsApp Devices &amp; Bot Rules
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Pair multi-device WhatsApp numbers via GOWA and configure automated reply rules.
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
                ? 'Connect a new WhatsApp number'
                : `Plan limit reached (${devices.length}/${maxDevices} devices). Upgrade to add more.`
            }
            onClick={() => {
              setError(null);
              setShowCreatePrompt((prev) => !prev);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add WhatsApp Number</span>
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
          className="mx-6 mt-5 p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-end gap-3"
        >
          <div className="flex-1">
            <label htmlFor="new-device-label" className="block text-xs font-medium text-slate-700">
              Device Slug Prefix (optional)
            </label>
            <input
              id="new-device-label"
              type="text"
              value={deviceLabel}
              onChange={(e) => setDeviceLabel(e.target.value)}
              placeholder="e.g. sales, support-eu, billing"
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
              {creating ? 'Provisioning...' : 'Generate QR Session'}
            </button>
          </div>
        </form>
      )}

      {/* Device List */}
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
              No WhatsApp numbers connected
            </h3>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              Add your first GOWA device to pair a WhatsApp account via QR code and start handling inbound messages.
            </p>
            <button
              type="button"
              onClick={() => setShowCreatePrompt(true)}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add WhatsApp Number</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
            {devices.map((device) => {
              const isConnected = device.connection_status === 'CONNECTED';
              const isQrReady = device.connection_status === 'QR_READY';

              return (
                <div
                  key={device.id}
                  className="p-5 bg-white flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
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
                          {isConnected ? 'Connected' : isQrReady ? 'QR Ready' : 'Disconnected'}
                        </span>
                      </span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="font-mono tabular-nums">
                        {device.phone_number || 'Awaiting QR pairing'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {device.keyword_rules.length} keyword {device.keyword_rules.length === 1 ? 'rule' : 'rules'}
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

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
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

                    {!isConnected && (
                      <button
                        type="button"
                        onClick={() => setQrDevice(device)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
                      >
                        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Scan QR</span>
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
                      aria-label={`Remove device ${device.gowa_device_id}`}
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

      {/* Live QR Code Scanner Modal */}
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
                  Bot Configuration
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  {configDevice.gowa_device_id} · {configDevice.phone_number || 'Unpaired'}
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
                    When disabled, n8n ignores inbound webhooks for this number without consuming quota.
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
                      <span>Upgrade to Pro</span>
                    </button>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Used by n8n when no keyword rule matches.{' '}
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
                      : 'Upgrade to Pro ($29/mo) or Business ($99/mo) to enable AI Agent fallback replies.'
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
                  placeholder="Type a sample customer WhatsApp message..."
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
