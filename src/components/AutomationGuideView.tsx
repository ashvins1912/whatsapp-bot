import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, Play, Terminal } from 'lucide-react';
import { ApiError, api, type WebhookTestResult, type WhatsAppDevice } from '../lib/api';
import { CHANNEL_META } from '../lib/channelMeta';
import {
  getFriendlyEmotionLabel,
  getFriendlyMatcherLabel,
  getFriendlyStrategyLabel,
} from '../lib/affectiveEngine';
import { useLocale } from '../lib/LocaleContext';
import { validatePhoneInput, type PhoneValidationResult } from '../lib/phoneNumber';
import { PhoneNumberField } from './PhoneNumberField';

interface AutomationGuideViewProps {
  devices: WhatsAppDevice[];
  onRefreshDashboard: () => Promise<void>;
}

export function AutomationGuideView({ devices, onRefreshDashboard }: AutomationGuideViewProps) {
  const { t, dialCountry } = useLocale();
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => devices.find((d) => d.bot_active)?.id || devices[0]?.id || ''
  );
  const [senderPhone, setSenderPhone] = useState(() =>
    dialCountry.exampleNational.replace(/\s+/g, '')
  );
  const [senderEditedByUser, setSenderEditedByUser] = useState(false);
  const [senderValidation, setSenderValidation] = useState<PhoneValidationResult | null>(null);
  const [showPhoneValidation, setShowPhoneValidation] = useState(false);
  const [messageText, setMessageText] = useState('bhaiya kimat kya hai?');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<WebhookTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showDeveloperTools, setShowDeveloperTools] = useState(false);

  useEffect(() => {
    if (!selectedDeviceId && devices.length > 0) {
      setSelectedDeviceId(devices.find((d) => d.bot_active)?.id || devices[0].id);
    }
  }, [devices, selectedDeviceId]);

  useEffect(() => {
    if (!senderEditedByUser) {
      setSenderPhone(dialCountry.exampleNational.replace(/\s+/g, ''));
      setSenderValidation(null);
    }
  }, [dialCountry.countryCode, dialCountry.exampleNational, senderEditedByUser]);

  async function handleTestWebhook(e: FormEvent) {
    e.preventDefault();
    if (!selectedDeviceId) {
      setError('Add and turn on at least one messaging channel first.');
      return;
    }
    const phoneCheck =
      senderValidation ||
      validatePhoneInput(senderPhone, dialCountry.countryCode, { allowHandle: true, required: true });
    if (!phoneCheck.valid) {
      setShowPhoneValidation(true);
      setError(phoneCheck.error || 'Enter a valid customer mobile number.');
      return;
    }

    setError(null);
    setResult(null);
    setRunning(true);
    try {
      const res = await api.testWebhook(selectedDeviceId, {
        sender_phone: phoneCheck.e164,
        message_text: messageText.trim(),
      });
      setResult(res);
      await onRefreshDashboard();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not run the live reply test.');
      }
      await onRefreshDashboard();
    } finally {
      setRunning(false);
    }
  }

  const routeLabel =
    result?.route_used === 'keyword'
      ? `Keyword Rule${result.matched_trigger ? ` ("${result.matched_trigger}")` : ''}`
      : result?.route_used === 'ai_agent'
        ? 'Smart AI Assistant'
        : result?.route_used === 'welcome'
          ? 'Welcome Greeting'
          : 'No Matching Rule';

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Live Customer Reply Tester */}
      <section aria-label="Live customer reply tester" className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <div className="pb-3.5 sm:pb-4 border-b border-slate-200">
          <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
            {t('auto_sim_title')}
          </h2>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
            {t('auto_sim_subtitle')}
          </p>
        </div>

        <div className="mt-3.5 -mx-4 px-4 sm:mx-0 sm:px-0 flex sm:flex-wrap gap-2 overflow-x-auto no-scrollbar pb-1">
          {[
            'bhaiya kimat kya hai?',
            'mera order #ORD-1042 kaha hai bahut late ho gaya!!',
            'upi ya qr code bhejo #ORD-1048',
            'hi pricing aur hours batao',
            'precio por favor',
          ].map((presetMsg) => (
            <button
              key={presetMsg}
              type="button"
              onClick={() => setMessageText(presetMsg)}
              className="min-h-[38px] sm:min-h-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 sm:py-1 text-xs font-medium text-slate-700 hover:border-emerald-600 hover:text-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {presetMsg}
            </button>
          ))}
        </div>

        <form onSubmit={handleTestWebhook} noValidate className="mt-3.5 grid grid-cols-1 md:grid-cols-12 gap-3.5 sm:gap-4 items-start">
          <div className="md:col-span-3">
            <label htmlFor="sim-device" className="block text-xs font-medium text-slate-700">
              {t('auto_target_channel')}
            </label>
            <select
              id="sim-device"
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              {devices.length === 0 ? (
                <option value="">No channels added yet</option>
              ) : (
                devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {CHANNEL_META[d.channel_type || 'WHATSAPP_GOWA'].shortLabel} · {d.gowa_device_id} (
                    {d.bot_active ? t('channels_bot_on') : t('channels_bot_off')})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="md:col-span-4">
            <PhoneNumberField
              id="sim-phone"
              label={t('auto_sender')}
              allowHandle
              required
              value={senderPhone}
              forceShowValidation={showPhoneValidation}
              onChange={(raw, val) => {
                setSenderEditedByUser(true);
                setSenderPhone(raw);
                setSenderValidation(val);
              }}
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="sim-message" className="block text-xs font-medium text-slate-700">
              {t('auto_message')}
            </label>
            <input
              id="sim-message"
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={t('config_dry_run_placeholder')}
              className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2 md:pt-5">
            <button
              type="submit"
              disabled={running || devices.length === 0}
              className="w-full min-h-[48px] sm:min-h-0 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 sm:py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer active:scale-[0.99]"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>{running ? '...' : t('auto_simulate_btn')}</span>
            </button>
          </div>
        </form>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {result && (
          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-semibold text-slate-900">
                  {result.allowed ? 'Ready to Reply' : 'Paused'}
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-600">
                  Handled by: <strong className="text-slate-900">{routeLabel}</strong>
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-600 tabular-nums">
                  Replies left: <strong className="text-slate-900">{result.remaining_quota.toLocaleString()}</strong>
                </span>
              </div>

              {result.affective_analysis?.entities?.orderId && (
                <span className="text-xs font-semibold text-emerald-700">
                  Order #{result.affective_analysis.entities.orderId}
                </span>
              )}
            </div>

            <p className="text-sm text-slate-800 bg-white border border-slate-200 rounded-lg p-3.5 whitespace-pre-wrap leading-relaxed">
              {result.reply_text}
            </p>

            {result.affective_analysis && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span>
                  <strong className="text-slate-800">{result.affective_analysis.detectedLanguageLabel}</strong> ·{' '}
                  {getFriendlyEmotionLabel(result.affective_analysis.emotion)}
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span>{getFriendlyStrategyLabel(result.affective_analysis.strategy)}</span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span>
                  {getFriendlyMatcherLabel(
                    result.affective_analysis.matchAlgorithm,
                    result.affective_analysis.matchConfidence
                  )}
                </span>
              </div>
            )}

            {result.payment_qr_url && (
              <div className="bg-white border border-slate-200 rounded-lg p-3 inline-flex items-center gap-3">
                <img
                  src={result.payment_qr_url}
                  alt="Customer Payment QR Code"
                  className="h-24 w-24 rounded-lg border border-slate-200 object-contain bg-white"
                />
                <div className="text-xs text-slate-600">
                  <div className="font-semibold text-slate-900">Payment QR Code Attached</div>
                  <div>Shared automatically with your customer reply</div>
                </div>
              </div>
            )}

            {result.interactive_options && result.interactive_options.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 mr-1">Quick replies:</span>
                {result.interactive_options.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMessageText(opt.payload)}
                    className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap cursor-pointer"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Public Channel Endpoints (Collapsed by Default) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <button
          type="button"
          aria-expanded={showDeveloperTools}
          onClick={() => setShowDeveloperTools((prev) => !prev)}
          className="w-full min-h-[56px] px-4 sm:px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-slate-600" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold text-slate-900">{t('auto_endpoints_title')}</div>
              <div className="text-xs text-slate-500">
                Public webhook addresses for Telegram, Instagram, and your website widget.
              </div>
            </div>
          </div>
          {showDeveloperTools ? (
            <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
          )}
        </button>

        {showDeveloperTools && (
          <div className="px-6 pb-6 pt-4 border-t border-slate-200">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="font-semibold text-slate-900">Telegram Incoming Link</div>
                <div className="mt-1 font-mono text-slate-700 break-all">
                  POST /api/webhooks/telegram/:slug
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="font-semibold text-slate-900">Instagram Incoming Link</div>
                <div className="mt-1 font-mono text-slate-700 break-all">
                  GET/POST /api/webhooks/instagram/:slug
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="font-semibold text-slate-900">Website Chat Box Script</div>
                <div className="mt-1 font-mono text-slate-700 break-all">
                  &lt;script src=&quot;/widget.js&quot; data-channel=&quot;:slug&quot;&gt;
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
