import { useState, type FormEvent } from 'react';
import { Check, Code2, Copy, MessageSquare, Send, X } from 'lucide-react';
import { ApiError, api, type WhatsAppDevice } from '../lib/api';
import { buildWebWidgetEmbedSnippet } from '../lib/channelMeta';

interface ChatBubble {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  routeUsed?: string;
}

interface WebWidgetPreviewModalProps {
  device: WhatsAppDevice;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export function WebWidgetPreviewModal({ device, onClose, onRefresh }: WebWidgetPreviewModalProps) {
  const [sessionId] = useState(() => `tester-${Math.random().toString(36).slice(2, 8)}`);
  const [messages, setMessages] = useState<ChatBubble[]>(() => [
    {
      id: 'greeting-init',
      sender: 'bot',
      text: device.channel_summary.widget_greeting || 'Hi! How can we help you today?',
    },
  ]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-domain.com';
  const embedSnippet = buildWebWidgetEmbedSnippet(origin, device.gowa_device_id);

  async function handleCopySnippet() {
    await navigator.clipboard.writeText(embedSnippet);
    setCopiedSnippet(true);
    window.setTimeout(() => setCopiedSnippet(false), 2000);
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;

    setDraft('');
    setError(null);
    const userMsg: ChatBubble = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text,
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await api.sendWidgetMessage(device.gowa_device_id, {
        session_id: sessionId,
        client_msg_id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        message_text: text,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}`,
          sender: 'bot',
          text: res.reply_text || 'Message received.',
          routeUsed: res.route_used,
        },
      ]);
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to send message to web chat endpoint.');
      }
      await onRefresh();
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="web-widget-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <MessageSquare className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            <div>
              <h3 id="web-widget-modal-title" className="font-display text-lg font-bold text-slate-900">
                Web Chat Widget UI &amp; Embed Code
              </h3>
              <p className="text-xs text-slate-500 font-mono">{device.gowa_device_id}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close web chat widget tester"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Embed Tag */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Code2 className="h-4 w-4 text-slate-600" aria-hidden="true" />
                <span>Website Embed Script</span>
              </div>
              <button
                type="button"
                onClick={handleCopySnippet}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {copiedSnippet ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedSnippet ? 'Copied Script' : 'Copy Embed Tag'}</span>
              </button>
            </div>
            <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 font-mono text-xs overflow-x-auto">
              {embedSnippet}
            </pre>
            <p className="text-xs text-slate-500">
              Allowed origins:{' '}
              <span className="font-mono text-slate-700">
                {device.channel_summary.allowed_origins || '*'}
              </span>
            </p>
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          {/* Live Interactive Chat Window */}
          <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
            <div className="bg-slate-900 px-4 py-3 text-white flex items-center justify-between">
              <span className="text-sm font-semibold">
                {device.channel_summary.widget_title || 'Support Chat'}
              </span>
              <span className="text-xs text-slate-300 font-mono">
                {device.bot_active ? 'Live Bot Active' : 'Bot Paused'}
              </span>
            </div>

            <div className="h-64 overflow-y-auto bg-slate-50 p-4 space-y-3">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      msg.sender === 'user'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-800'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                    {msg.routeUsed && (
                      <span className="mt-1 block font-mono text-[10px] text-slate-400">
                        route: {msg.routeUsed}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleSend} className="p-3 border-t border-slate-200 bg-white flex items-center gap-2">
              <label htmlFor="web-widget-chat-input" className="sr-only">
                Test web chat message
              </label>
              <input
                id="web-widget-chat-input"
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type a customer message (e.g. pricing)..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{sending ? 'Sending...' : 'Send'}</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
