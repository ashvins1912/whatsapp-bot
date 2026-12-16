import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Download, Play, Terminal } from 'lucide-react';
import { ApiError, api, type WebhookTestResult, type WhatsAppDevice } from '../lib/api';

interface AutomationGuideViewProps {
  devices: WhatsAppDevice[];
  onRefreshDashboard: () => Promise<void>;
}

export function AutomationGuideView({ devices, onRefreshDashboard }: AutomationGuideViewProps) {
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => devices.find((d) => d.bot_active)?.id || devices[0]?.id || ''
  );
  const [senderPhone, setSenderPhone] = useState('+14155550133');
  const [messageText, setMessageText] = useState('Can you send me pricing?');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<WebhookTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [workflowJson, setWorkflowJson] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  useEffect(() => {
    if (!selectedDeviceId && devices.length > 0) {
      setSelectedDeviceId(devices.find((d) => d.bot_active)?.id || devices[0].id);
    }
  }, [devices, selectedDeviceId]);

  useEffect(() => {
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
  }, []);

  async function handleTestWebhook(e: FormEvent) {
    e.preventDefault();
    if (!selectedDeviceId) {
      setError('Connect at least one WhatsApp device first.');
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
        setError(`${err.message} (HTTP ${err.status})`);
      } else {
        setError('Failed to simulate n8n webhook.');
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
    a.download = 'multi-tenant-gowa-n8n.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopyCurl() {
    const dev = devices.find((d) => d.id === selectedDeviceId);
    const gowaId = dev?.gowa_device_id || 'your-gowa-device-id';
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

  return (
    <div className="space-y-6">
      {/* Live n8n Webhook Simulator */}
      <section aria-label="n8n webhook quota simulator" className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-200">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Live Omnichannel Quota &amp; Routing Tester
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Trigger an inbound message event against any connected WhatsApp, Telegram, Instagram, or Web Chat channel.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="font-mono text-xs text-slate-500 hidden md:inline">
              POST /api/internal/n8n/authorize-and-reply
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
              <span>{copiedCurl ? 'Copied cURL' : 'Copy cURL'}</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleTestWebhook} className="mt-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label htmlFor="sim-device" className="block text-xs font-medium text-slate-700">
              Target Bot Channel
            </label>
            <select
              id="sim-device"
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              {devices.length === 0 ? (
                <option value="">No channels available</option>
              ) : (
                devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    [{d.channel_type}] {d.gowa_device_id} ({d.bot_active ? 'Bot ON' : 'Bot OFF'})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="sim-phone" className="block text-xs font-medium text-slate-700">
              Sender Handle / Phone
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
              Incoming Customer Message
            </label>
            <input
              id="sim-message"
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="e.g. pricing or shipping status?"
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
              <span>{running ? 'Running...' : 'Simulate'}</span>
            </button>
          </div>
        </form>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {result && (
          <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold text-slate-900">
                Authorization: {result.allowed ? 'Allowed' : 'Blocked'}
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="text-slate-600">
                Route: <strong className="font-mono text-slate-900">{result.route_used}</strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-mono text-slate-600 tabular-nums">
                Remaining Quota: {result.remaining_quota.toLocaleString()}
              </span>
            </div>
            <p className="text-sm text-slate-800 bg-white border border-slate-200 rounded-lg p-3">
              {result.reply_text}
            </p>
          </div>
        )}
      </section>

      {/* Omnichannel Webhook Reference */}
      <section aria-label="Omnichannel webhook endpoints" className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="font-display text-lg font-semibold text-slate-900">
          Omnichannel Integration Endpoints
        </h2>
        <p className="mt-0.5 text-sm text-slate-600">
          All channels enforce your atomic monthly reply quota, keyword rules, and encrypted AI system prompt.
        </p>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">Telegram Bot API Webhook</div>
            <div className="mt-1 font-mono text-slate-700 break-all">
              POST /api/webhooks/telegram/:slug
            </div>
            <p className="mt-1.5 text-slate-600">
              Verifies <span className="font-mono">X-Telegram-Bot-Api-Secret-Token</span> and automatically replies via Telegram <span className="font-mono">sendMessage</span>.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">Instagram DM Webhook (Meta Graph v21.0)</div>
            <div className="mt-1 font-mono text-slate-700 break-all">
              GET/POST /api/webhooks/instagram/:slug
            </div>
            <p className="mt-1.5 text-slate-600">
              Handles Meta <span className="font-mono">hub.challenge</span> verification and validates <span className="font-mono">X-Hub-Signature-256</span> HMAC-SHA256 payloads.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">Embeddable Web Chat UI Widget</div>
            <div className="mt-1 font-mono text-slate-700 break-all">
              &lt;script src=&quot;/widget.js&quot; data-channel=&quot;:slug&quot;&gt;
            </div>
            <p className="mt-1.5 text-slate-600">
              Enforces per-channel <span className="font-mono">allowed_origins</span> CORS allowlisting and rate-limited visitor chat sessions.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">WhatsApp GOWA + n8n Gateway</div>
            <div className="mt-1 font-mono text-slate-700 break-all">
              POST /api/internal/n8n/authorize-and-reply
            </div>
            <p className="mt-1.5 text-slate-600">
              Protected by <span className="font-mono">x-internal-secret</span> and <span className="font-mono">x-idempotency-key</span> deduplication.
            </p>
          </div>
        </div>
      </section>

      {/* Importable n8n Workflow JSON */}
      <section aria-label="Importable n8n workflow template" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Terminal className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Multi-Tenant n8n Workflow (multi-tenant-gowa-n8n.json)
              </h2>
              <p className="text-xs text-slate-600">
                Import this JSON directly into n8n and set BACKEND_URL, INTERNAL_N8N_SECRET, and GOWA_BASE_URL environment variables.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyWorkflow}
              disabled={!workflowJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadWorkflow}
              disabled={!workflowJson}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download JSON</span>
            </button>
          </div>
        </div>

        <pre className="p-6 bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto max-h-96 leading-relaxed">
          {workflowJson || 'Loading workflow definition...'}
        </pre>
      </section>
    </div>
  );
}
