import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  User,
  Bot,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { ApiError, api, type WhatsAppDevice } from '../lib/api';
import {
  ASSISTANT_EMOJI_OPTIONS,
  ASSISTANT_TONE_OPTIONS,
  DEFAULT_ASSISTANT_PERSONA,
  sanitizePersonaConfig,
  type AssistantEmojiStyle,
  type AssistantPersonaConfig,
  type AssistantTone,
  type ConversationalMatchMethod,
  type ConversationalMoment,
  type ConversationalQuickReply,
} from '../lib/conversationalAssistant';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  moment?: ConversationalMoment;
  language?: 'en' | 'hi-Latn' | 'hi' | 'es';
  matchMethod?: ConversationalMatchMethod;
  matchConfidence?: number;
  quickReplies?: ConversationalQuickReply[];
  timestamp: string;
}

interface ConversationalAssistantViewProps {
  devices: WhatsAppDevice[];
  userId: string;
}

const QUICK_PROMPTS = [
  { label: 'Hi', text: 'Hi' },
  { label: 'Happy birthday!', text: 'Happy birthday!' },
  { label: 'India states?', text: 'How many states in India?' },
  { label: 'Rajasthan capital?', text: 'Rajasthan ki capital kya hai?' },
  { label: 'Latest India news', text: 'Latest India news' },
  { label: 'Capital of Japan?', text: 'Capital of Japan?' },
  { label: 'Namaste, kaise ho?', text: 'Namaste, kaise ho?' },
  { label: 'Bye tc!', text: 'Bye tc!' },
];

function renderMessageWithNewsLinks(text: string, isUser: boolean) {
  if (isUser) return text;
  const parts = text.split(/(https:\/\/news\.google\.com\/[^\s<>"')]+)/gi);
  if (parts.length === 1) return text;
  return parts.map((part, idx) => {
    if (/^https:\/\/news\.google\.com\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="text-emerald-700 underline underline-offset-2 hover:text-emerald-800 break-all"
        >
          Read on Google News
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

const MOMENT_LABELS: Record<ConversationalMoment, string> = {
  greeting: 'Greeting',
  birthday_wish: 'Birthday wish',
  celebration_wish: 'Wishes',
  gratitude: 'Thanks',
  wellbeing: 'Check-in',
  farewell: 'Farewell',
  identity: 'Intro',
  compliment: 'Appreciation',
  open_chat: 'Chat',
};

const LANG_LABELS: Record<'en' | 'hi-Latn' | 'hi' | 'es', string> = {
  en: 'English',
  'hi-Latn': 'Hinglish',
  hi: 'Hindi',
  es: 'Spanish',
};

const MATCH_LABELS: Record<ConversationalMatchMethod, string> = {
  exact: 'Exact',
  regex: 'Smart match',
  phonetic_hinglish: 'Phonetic Hinglish',
  fuzzy_ensemble: 'Fuzzy match',
  ngram_dice: 'N-gram match',
  fallback: 'Conversational',
};

function formatTime(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getPersonaStorageKey(userId: string): string {
  return `relaywa_assistant_persona_${userId}`;
}

function makeSessionId(): string {
  return `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function ConversationalAssistantView({
  devices,
  userId,
}: ConversationalAssistantViewProps) {
  const [persona, setPersona] = useState<AssistantPersonaConfig>(() => {
    try {
      const raw = localStorage.getItem(getPersonaStorageKey(userId));
      if (!raw) return { ...DEFAULT_ASSISTANT_PERSONA };
      const parsed = sanitizePersonaConfig(JSON.parse(raw));
      if (parsed.assistantName.toLowerCase() === 'maya') {
        parsed.assistantName = DEFAULT_ASSISTANT_PERSONA.assistantName;
      }
      return parsed;
    } catch {
      return { ...DEFAULT_ASSISTANT_PERSONA };
    }
  });
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [showSettings, setShowSettings] = useState(false);
  const [sessionId, setSessionId] = useState<string>(() => makeSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome-0',
      role: 'assistant',
      text: `Hi there! I'm ${DEFAULT_ASSISTANT_PERSONA.assistantName}. Send me a "Hi", "Happy birthday!", or anything else — try sending the same message twice to see a fresh, natural reply each time.`,
      moment: 'greeting',
      timestamp: formatTime(),
    },
  ]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(getPersonaStorageKey(userId), JSON.stringify(persona));
    } catch {
      // Ignore storage quota errors
    }
  }, [persona, userId]);

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [messages, sending]);

  function updatePersona(patch: Partial<AssistantPersonaConfig>) {
    setPersona((prev) => sanitizePersonaConfig({ ...prev, ...patch }));
  }

  async function sendMessage(rawText: string) {
    const text = rawText.trim();
    if (!text || sending) return;

    setError(null);
    setDraft('');
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text,
      timestamp: formatTime(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await api.chatAssistant({
        message: text,
        session_id: sessionId,
        channel_id: selectedChannelId || undefined,
        persona,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: res.reply,
          moment: res.moment,
          language: res.language,
          matchMethod: res.match_method,
          matchConfidence: res.match_confidence,
          quickReplies: res.quick_replies,
          timestamp: formatTime(),
        },
      ]);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not reach the assistant right now. Please try again.'
      );
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(draft);
  }

  async function handleResetChat() {
    const prevSession = sessionId;
    const nextSession = makeSessionId();
    setSessionId(nextSession);
    setError(null);
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        text: `Fresh start! I'm ${persona.assistantName} — say hi, drop a wish, or chat about anything on your mind.`,
        moment: 'greeting',
        timestamp: formatTime(),
      },
    ]);
    await api
      .resetAssistant({
        session_id: prevSession,
        channel_id: selectedChannelId || undefined,
      })
      .catch(() => {});
  }

  const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.text || '';

  return (
    <div className="space-y-4">
      {/* Assistant Header & Collapsible Persona Settings */}
      <section
        aria-label="Conversational assistant settings"
        className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
      >
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 truncate">
                {persona.assistantName}
                <span className="hidden sm:inline"> · Personal Assistant</span>
              </h2>
              <p className="text-xs text-slate-500 truncate">
                <span className="sm:hidden">English &amp; Hinglish chat</span>
                <span className="hidden sm:inline">
                  Warm, human-like replies that remember context and never repeat.
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              aria-expanded={showSettings}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Personality</span>
              {showSettings ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={handleResetChat}
              aria-label="New chat"
              title="Start a new chat"
              className="min-h-[44px] min-w-[44px] sm:w-auto sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">New chat</span>
            </button>
          </div>
        </div>

        {showSettings && (
          <div className="px-4 pb-4 pt-3 sm:px-6 sm:pb-5 border-t border-slate-200 bg-slate-50/70 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Assistant Name</span>
                <input
                  type="text"
                  value={persona.assistantName}
                  onChange={(e) => updatePersona({ assistantName: e.target.value })}
                  maxLength={40}
                  placeholder="Ashvin"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </label>

              {devices.length > 0 && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Optional Channel Context
                  </span>
                  <select
                    value={selectedChannelId}
                    onChange={(e) => setSelectedChannelId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">General friendly assistant</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.gowa_device_id} {d.phone_number ? `(${d.phone_number})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Conversation Tone</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ASSISTANT_TONE_OPTIONS.map((opt) => {
                  const active = persona.tone === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => updatePersona({ tone: opt.value as AssistantTone })}
                      className={`min-h-[44px] text-left rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer ${
                        active
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] text-slate-500">{opt.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-700 block">Emoji Style</span>
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 gap-1">
                  {ASSISTANT_EMOJI_OPTIONS.map((opt) => {
                    const active = persona.emojiStyle === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          updatePersona({ emojiStyle: opt.value as AssistantEmojiStyle })
                        }
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Extra Style Note (optional)
              </span>
              <input
                type="text"
                value={persona.customInstructions || ''}
                onChange={(e) => updatePersona({ customInstructions: e.target.value })}
                maxLength={400}
                placeholder="e.g., Speak casually like a warm store host and keep replies short."
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>
          </div>
        )}
      </section>

      {/* Live Conversational Chat Thread */}
      <section
        aria-label="Assistant chat conversation"
        className="bg-white border border-slate-200 rounded-2xl flex flex-col overflow-hidden"
      >
        <div
          ref={messagesContainerRef}
          data-testid="assistant-messages"
          className="px-3.5 pt-3.5 pb-5 sm:px-6 sm:pt-4 sm:pb-6 space-y-3 min-h-[220px] max-h-[40dvh] sm:min-h-[320px] sm:max-h-[440px] overflow-y-auto bg-slate-50/60"
        >
          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isLatestAssistant =
              !isUser && idx === messages.length - 1 && (msg.quickReplies?.length || 0) > 0;
            return (
              <div key={msg.id} className="space-y-2">
                <div
                  data-role={msg.role}
                  className={`flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="h-7 w-7 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 mb-0.5">
                      <Bot className="h-4 w-4" aria-hidden="true" />
                    </div>
                  )}
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-xs ${
                      isUser
                        ? 'bg-emerald-600 text-white rounded-br-md'
                        : 'bg-white text-slate-900 border border-slate-200 rounded-bl-md'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">
                      {renderMessageWithNewsLinks(msg.text, isUser)}
                    </p>
                    <div
                      className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] ${
                        isUser ? 'text-emerald-100 justify-end' : 'text-slate-400'
                      }`}
                    >
                      {!isUser && msg.moment && (
                        <span className="font-medium text-emerald-700">
                          {MOMENT_LABELS[msg.moment]}
                        </span>
                      )}
                      {!isUser && msg.language && (
                        <span className="text-slate-500">{LANG_LABELS[msg.language]}</span>
                      )}
                      {!isUser && msg.matchMethod && msg.matchMethod !== 'fallback' && (
                        <span className="text-slate-400">{MATCH_LABELS[msg.matchMethod]}</span>
                      )}
                      <span className="tabular-nums">{msg.timestamp}</span>
                    </div>
                  </div>
                  {isUser && (
                    <div className="h-7 w-7 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mb-0.5">
                      <User className="h-4 w-4" aria-hidden="true" />
                    </div>
                  )}
                </div>

                {isLatestAssistant && (
                  <div
                    data-testid="assistant-quick-replies"
                    className="pl-9 flex flex-wrap gap-1.5"
                  >
                    {msg.quickReplies!.map((qr) => (
                      <button
                        key={qr.id}
                        type="button"
                        disabled={sending}
                        onClick={() => void sendMessage(qr.text)}
                        className="min-h-[36px] rounded-xl border border-emerald-300 bg-white px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 active:scale-[0.98] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {qr.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {sending && (
            <div className="flex items-end gap-2 justify-start" aria-live="polite">
              <div className="h-7 w-7 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <Bot className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="rounded-2xl rounded-bl-md border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
                {persona.assistantName} is typing…
              </div>
            </div>
          )}
        </div>

        {/* Quick Try Chips */}
        <div className="border-t border-slate-200 bg-white px-3 pt-2.5 sm:px-4">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2">
            {lastUserMessage && (
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendMessage(lastUserMessage)}
                className="min-h-[36px] shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                Send &ldquo;{lastUserMessage.slice(0, 18)}
                {lastUserMessage.length > 18 ? '…' : ''}&rdquo; again
              </button>
            )}
            {QUICK_PROMPTS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                disabled={sending}
                onClick={() => void sendMessage(chip.text)}
                className="min-h-[36px] shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-3 mb-2 sm:mx-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="border-t border-slate-200 bg-white p-3 sm:p-4 flex items-center gap-2"
        >
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={1000}
            placeholder={`Say hi, send birthday wishes, or chat with ${persona.assistantName}…`}
            aria-label="Message assistant"
            className="flex-1 min-w-0 min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Send message"
            className="min-h-[46px] min-w-[46px] sm:px-4 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer shrink-0 active:scale-[0.98]"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </section>
    </div>
  );
}
