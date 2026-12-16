import { useEffect, useState, type FormEvent } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Download, Play, ShieldCheck, Terminal } from 'lucide-react';
import { ApiError, api, type WebhookTestResult, type WhatsAppDevice } from '../lib/api';
import { CHANNEL_META } from '../lib/channelMeta';
import {
  getFriendlyEmotionLabel,
  getFriendlyMatcherLabel,
  getFriendlyStrategyLabel,
} from '../lib/affectiveEngine';
import { useLocale } from '../lib/LocaleContext';

interface AutomationGuideViewProps {
  devices: WhatsAppDevice[];
  onRefreshDashboard: () => Promise<void>;
}

export function AutomationGuideView({ devices, onRefreshDashboard }: AutomationGuideViewProps) {
  const { t } = useLocale();
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => devices.find((d) => d.bot_active)?.id || devices[0]?.id || ''
  );
  const [senderPhone, setSenderPhone] = useState('+14155550133');
  const [messageText, setMessageText] = useState('bhaiya kimat kya hai?');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<WebhookTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showDeveloperTools, setShowDeveloperTools] = useState(false);
  const [workflowJson, setWorkflowJson] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  useEffect(() => {
    if (!selectedDeviceId && devices.length > 0) {
      setSelectedDeviceId(devices.find((d) => d.bot_active)?.id || devices[0].id);
    }
  }, [devices, selectedDeviceId]);

  useEffect(() => {
    if (!showDeveloperTools || workflowJson) return;
    let active = true;
    fetch('/api/n8n/workflow', { credentials: 'include' })
      .then((res) => (res.ok ? res.text() : ''))
      .then((text) => {
        if (active && text) setWorkflowJson(text);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [showDeveloperTools, workflowJson]);

  async function handleTestWebhook(e: FormEvent) {
    e.preventDefault();
    if (!selectedDeviceId) {
      setError('Add and turn on at least one messaging channel first.');
      return;
    }
    setError(null);
    setResult(null);
    setRunning(true);
    try {
      const res = await api.testWebhook(selectedDeviceId, {
        sender_phone: senderPhone.trim(),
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

  async function handleCopyWorkflow() {
    if (!workflowJson) return;
    await navigator.clipboard.writeText(workflowJson);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  function handleDownloadWorkflow() {
    if (!workflowJson) return;
    const blob = new Blob([workflowJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'relaywa-automation-workflow.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopyCurl() {
    const dev = devices.find((d) => d.id === selectedDeviceId);
    const gowaId = dev?.gowa_device_id || 'your-channel-id';
    const cmd = [
      `curl -X POST "${window.location.origin}/api/internal/n8n/authorize-and-reply" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -H "x-internal-secret: $INTERNAL_N8N_SECRET" \\`,
      `  -H "x-idempotency-key: msg-$(date +%s)" \\`,
      `  -d '${JSON.stringify({
        gowa_device_id: gowaId,
        sender_phone: senderPhone.trim() || '+14155550133',
        message_text: messageText.trim() || 'pricing',
      })}'`,
    ].join('\n');
    await navigator.clipboard.writeText(cmd);
    setCopiedCurl(true);
    window.setTimeout(() => setCopiedCurl(false), 2000);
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
    <div className="space-y-6">
      {/* Live Customer Reply Tester */}
      <section aria-label="Live customer reply tester" className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            {t('auto_sim_title')}
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            {t('auto_sim_subtitle')}
          </p>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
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
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:border-emerald-600 hover:text-emerald-800 cursor-pointer"
            >
              {presetMsg}
            </button>
          ))}
        </div>

        <form onSubmit={handleTestWebhook} className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label htmlFor="sim-device" className="block text-xs font-medium text-slate-700">
              {t('auto_target_channel')}
            </label>
            <select
              id="sim-device"
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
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

          <div className="md:col-span-3">
            <label htmlFor="sim-phone" className="block text-xs font-medium text-slate-700">
              {t('auto_sender')}
            </label>
            <input
              id="sim-phone"
              type="text"
              value={senderPhone}
              onChange={(e) => setSenderPhone(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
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
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={running || devices.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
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
                  Status: {result.allowed ? 'Ready to Reply' : 'Paused'}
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

              {result.affective_analysis?.qualityAssurance && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  <span>
                    Quality Score {result.affective_analysis.qualityAssurance.score}/100 ·{' '}
                    {result.affective_analysis.qualityAssurance.summaryLabel}
                  </span>
                </span>
              )}
            </div>

            {result.affective_analysis && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                <div>
                  <div className="text-slate-400">Customer Language</div>
                  <div className="font-semibold text-slate-900">
                    {result.affective_analysis.detectedLanguageLabel}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Customer Mood</div>
                  <div className="font-semibold text-slate-900">
                    {getFriendlyEmotionLabel(result.affective_analysis.emotion)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Reply Approach</div>
                  <div className="font-semibold text-slate-900">
                    {getFriendlyStrategyLabel(result.affective_analysis.strategy)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">How It Matched</div>
                  <div className="font-semibold text-slate-900">
                    {getFriendlyMatcherLabel(
                      result.affective_analysis.matchAlgorithm,
                      result.affective_analysis.matchConfidence
                    )}
                  </div>
                </div>
              </div>
            )}

            {result.affective_analysis?.entities?.orderId && (
              <div className="text-xs font-medium text-emerald-800">
                Order detected automatically: #{result.affective_analysis.entities.orderId}
              </div>
            )}

            <p className="text-sm text-slate-800 bg-white border border-slate-200 rounded-lg p-3.5 whitespace-pre-wrap leading-relaxed">
              {result.reply_text}
            </p>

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
                <span className="text-[11px] text-slate-500 mr-1">Quick-reply buttons:</span>
                {result.interactive_options.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMessageText(opt.payload)}
                    className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Optional Developer Setup (Collapsed by Default) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <button
          type="button"
          aria-expanded={showDeveloperTools}
          onClick={() => setShowDeveloperTools((prev) => !prev)}
          className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-slate-600" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold text-slate-900">{t('auto_endpoints_title')}</div>
              <div className="text-xs text-slate-500">
                Only needed if connecting custom apps or external automation tools yourself.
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
          <div className="px-6 pb-6 pt-2 border-t border-slate-200 space-y-6">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-600">
                Channel connection addresses &amp; copyable request example
              </span>
              <button
                type="button"
                onClick={handleCopyCurl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                {copiedCurl ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedCurl ? 'Copied Test Command' : 'Copy Test Command'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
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
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="font-semibold text-slate-900">External Reply Gateway</div>
                <div className="mt-1 font-mono text-slate-700 break-all">
                  POST /api/internal/n8n/authorize-and-reply
                </div>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="text-xs font-semibold text-slate-900">{t('auto_workflow_title')}</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyWorkflow}
                    disabled={!workflowJson}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copied ? 'Copied' : 'Copy File'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadWorkflow}
                    disabled={!workflowJson}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download File</span>
                  </button>
                </div>
              </div>
              <pre className="p-4 bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto max-h-64 leading-relaxed">
                {workflowJson || 'Loading workflow template...'}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
