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
  Brain,
  Trash2,
  Store,
  ShieldCheck,
  PauseCircle,
  PlayCircle,
  Network,
} from 'lucide-react';
import type { BusinessCatalogSnapshot } from '../lib/businessCatalog';
import { useLocale } from '../lib/LocaleContext';
import { BusinessCatalogPanel } from './BusinessCatalogPanel';
import { redactSecretFromText } from '../lib/privacyCrypto';
import type { ContextGraphSnapshot } from '../lib/contextGraph';
import type {
  ConversationTopic,
  SharedKnowledgeSnapshot,
  UserEmotion,
  UserKnowledgeProfile,
} from '../lib/conversationMemory';
import { ApiError, api, type PrivacyStatusSnapshot, type WhatsAppDevice } from '../lib/api';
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
  role: 'user' | 'assistant' | 'system_skip';
  text: string;
  moment?: ConversationalMoment;
  language?: 'en' | 'hi-Latn' | 'hi' | 'es';
  matchMethod?: ConversationalMatchMethod;
  matchConfidence?: number;
  quickReplies?: ConversationalQuickReply[];
  emotion?: UserEmotion;
  topic?: ConversationTopic;
  skipReason?: string;
  analysisScore?: number;
  timestamp: string;
}

interface ConversationalAssistantViewProps {
  devices: WhatsAppDevice[];
  userId: string;
}

const GENERAL_QUICK_PROMPTS = [
  { label: 'Latest OTT picks', text: 'Recommend latest OTT web series' },
  { label: 'Bored, suggest a show', text: "I'm bored, suggest something good to watch" },
  { label: 'Hindi comedy OTT', text: 'Best Hindi comedy show on OTT' },
  { label: 'Latest India news', text: 'Latest India news' },
  { label: 'Rajasthan capital?', text: 'Rajasthan ki capital kya hai?' },
  { label: 'India states?', text: 'How many states in India?' },
  { label: 'Capital of Japan?', text: 'Capital of Japan?' },
  { label: 'Happy birthday!', text: 'Happy birthday!' },
  { label: '👍', text: '👍' },
  { label: 'ok', text: 'ok' },
];

const BUSINESS_QUICK_PROMPTS = [
  { label: 'Browse categories', text: 'Show categories' },
  { label: 'All products', text: 'Show all products' },
  { label: 'Fuzzy: earbds', text: 'earbds price?' },
  { label: 'Hinglish: joote', text: 'joote dikhao' },
  { label: 'Under 1500', text: 'Products under 1500' },
  { label: 'Google: iPhone 16', text: 'Google iPhone 16 price' },
  { label: 'Add product example', text: 'add product Smart Lamp category Home & Living price 799 stock in desc Touch dimmer LED lamp' },
];

const SKIP_REASON_LABELS: Record<string, string> = {
  EMOJI_ONLY: 'Emoji-only reaction',
  PUNCTUATION_ONLY: 'Punctuation only',
  FILLER_NOISE: 'Filler sound',
  CLOSED_STATEMENT: 'Closed statement',
  ACKNOWLEDGEMENT_ONLY: 'Acknowledgement only',
  CLOSING_FOLLOWUP: 'Conversation already closed',
  LOW_CONVERSATIONAL_WEIGHT: 'Low conversational intent',
  USER_RESPONDED_TAKEOVER: 'Bot yielded — you already replied',
  AUTO_REPLY_PAUSED: 'Auto-reply is OFF',
  CHAT_PAUSED: 'Chat paused',
};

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

const TOPIC_LABELS: Record<ConversationTopic, string> = {
  ott: 'OTT picks',
  news: 'Google News',
  gk: 'General knowledge',
  social: 'Chat',
  chat: 'Chat',
};

const EMOTION_LABELS: Record<UserEmotion, string> = {
  happy: 'Happy',
  excited: 'Excited',
  stressed: 'Stressed',
  sad: 'Low mood',
  bored: 'Bored',
  tired: 'Tired',
  curious: 'Curious',
  romantic: 'Romantic',
  nostalgic: 'Nostalgic',
  grateful: 'Grateful',
  frustrated: 'Frustrated',
  neutral: 'Neutral',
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
  const { currency } = useLocale();
  const [assistantMode, setAssistantMode] = useState<'general' | 'business'>('general');
  const [catalog, setCatalog] = useState<BusinessCatalogSnapshot | null>(null);
  const [showCatalog, setShowCatalog] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [showSettings, setShowSettings] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [userMemory, setUserMemory] = useState<UserKnowledgeProfile | null>(null);
  const [sharedKnowledge, setSharedKnowledge] = useState<SharedKnowledgeSnapshot | null>(null);
  const [contextGraph, setContextGraph] = useState<ContextGraphSnapshot | null>(null);
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatusSnapshot | null>(null);
  const [togglingTakeover, setTogglingTakeover] = useState(false);
  const [clearingMemory, setClearingMemory] = useState(false);
  const [clearingGraph, setClearingGraph] = useState(false);
  const [sessionId, setSessionId] = useState<string>(() => makeSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome-0',
      role: 'assistant',
      text: `Hi there! I'm ${DEFAULT_ASSISTANT_PERSONA.assistantName}. Ask me for latest OTT recommendations matched to your mood, India & world knowledge, or Google News — and the more we chat, the better I understand what you enjoy.`,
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
    let active = true;
    api
      .getAssistantMemory()
      .then((res) => {
        if (!active) return;
        setUserMemory(res.user_memory);
        setSharedKnowledge(res.shared_knowledge);
      })
      .catch(() => {});
    api
      .getBusinessCatalog()
      .then((res) => {
        if (!active) return;
        setCatalog(res);
      })
      .catch(() => {});
    api
      .getPrivacySettings()
      .then((res) => {
        if (!active) return;
        setPrivacyStatus(res.status);
      })
      .catch(() => {});
    api
      .getContextGraph()
      .then((res) => {
        if (!active) return;
        setContextGraph(res.graph);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId]);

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
    const displayText = redactSecretFromText(text);
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: displayText,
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
        mode: assistantMode,
        currency,
      });
      if (res.catalog) {
        setCatalog(res.catalog);
      }
      if (res.privacy_status) {
        setPrivacyStatus(res.privacy_status);
      }
      if (res.context_graph) {
        setContextGraph(res.context_graph);
      }
      if (res.should_reply === false || !res.reply.trim()) {
        const reasonText =
          (res.skip_reason && SKIP_REASON_LABELS[res.skip_reason]) || 'No reply needed';
        setMessages((prev) => [
          ...prev,
          {
            id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role: 'system_skip',
            text: `No reply sent · ${reasonText}`,
            skipReason: res.skip_reason,
            analysisScore: res.analysis?.conversationalScore,
            timestamp: formatTime(),
          },
        ]);
      } else {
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
            emotion: res.emotion,
            topic: res.topic,
            timestamp: formatTime(),
          },
        ]);
        if (res.user_memory !== undefined) setUserMemory(res.user_memory);
        if (res.shared_knowledge) setSharedKnowledge(res.shared_knowledge);
      }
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
        mode: assistantMode,
      })
      .catch(() => {});
  }

  async function handleClearMemory() {
    if (clearingMemory) return;
    setClearingMemory(true);
    try {
      const res = await api.clearAssistantMemory();
      setUserMemory(null);
      setSharedKnowledge(res.shared_knowledge);
    } catch {
      // Leave current UI intact on transient failure
    } finally {
      setClearingMemory(false);
    }
  }

  async function handleClearContextGraph() {
    if (clearingGraph) return;
    setClearingGraph(true);
    try {
      const res = await api.clearContextGraph();
      setContextGraph(res.graph);
    } catch {
      // Ignore transient failure
    } finally {
      setClearingGraph(false);
    }
  }

  const isCurrentChatPaused = Boolean(
    privacyStatus?.pausedChats?.some(
      (c) => c.scopeKey === 'assistant' && c.contactKey === sessionId
    )
  );

  async function handleToggleTakeover() {
    if (togglingTakeover) return;
    setTogglingTakeover(true);
    setError(null);
    try {
      const action = isCurrentChatPaused ? 'resume' : 'pause';
      const res = await api.updateChatTakeover({
        action,
        scope_key: 'assistant',
        contact_key: sessionId,
        reason: 'owner_replied',
      });
      setPrivacyStatus(res.status);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update chat pause state.');
    } finally {
      setTogglingTakeover(false);
    }
  }

  function handleSwitchMode(nextMode: 'general' | 'business') {
    if (nextMode === assistantMode) return;
    setAssistantMode(nextMode);
    setError(null);
    setShowSettings(false);
    setShowMemory(false);
    setShowCatalog(nextMode === 'business');
    setSessionId(makeSessionId());
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        text:
          nextMode === 'business'
            ? `Business & Seller mode active! Browse categories, search products (even with typos or Hinglish like "earbds" or "joote"), filter by budget ("under 1500"), check Google market updates ("Google iPhone 16"), or add items right in chat with "add product Name category Cat price 499".`
            : `Hi there! I'm ${persona.assistantName}. Ask me for latest OTT recommendations matched to your mood, India & world knowledge, or Google News — zero business clutter.`,
        moment: 'greeting',
        timestamp: formatTime(),
      },
    ]);
  }

  const activeQuickPrompts = assistantMode === 'business' ? BUSINESS_QUICK_PROMPTS : GENERAL_QUICK_PROMPTS;
  const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.text || '';

  return (
    <div className="space-y-4">
      {/* Assistant Header & Collapsible Persona Settings */}
      <section
        aria-label="Conversational assistant settings"
        className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
      >
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 truncate">
                {persona.assistantName}
                <span className="hidden sm:inline">
                  {assistantMode === 'business' ? ' · Seller Assistant' : ' · Personal Assistant'}
                </span>
              </h2>
              <p className="text-xs text-slate-500 truncate">
                <span className="sm:hidden">
                  {assistantMode === 'business'
                    ? 'Products, categories & Google lookup'
                    : 'English & Hinglish chat'}
                </span>
                <span className="hidden sm:inline">
                  {assistantMode === 'business'
                    ? 'Fuzzy product search, categories, chat-to-add items, and Google market info.'
                    : 'Warm, human-like replies that remember context and never repeat.'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 flex-wrap">
            <div
              role="group"
              aria-label="Assistant mode"
              className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 gap-0.5"
            >
              <button
                type="button"
                onClick={() => handleSwitchMode('general')}
                className={`min-h-[38px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  assistantMode === 'general'
                    ? 'bg-white text-emerald-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                General
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('business')}
                className={`min-h-[38px] inline-flex items-center gap-1 px-2.5 sm:px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  assistantMode === 'business'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Store className="h-3.5 w-3.5" aria-hidden="true" />
                Business
              </button>
            </div>
            {assistantMode === 'business' && (
              <button
                type="button"
                onClick={() => {
                  setShowCatalog((prev) => !prev);
                  setShowSettings(false);
                  setShowMemory(false);
                }}
                aria-expanded={showCatalog}
                aria-label="Products and categories catalog"
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-2.5 sm:px-3 text-xs font-semibold cursor-pointer ${
                  showCatalog
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Store className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">
                  Catalog ({catalog?.products.length ?? 0})
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowMemory((prev) => !prev);
                setShowSettings(false);
                setShowCatalog(false);
              }}
              aria-expanded={showMemory}
              aria-label="Memory and insights"
              className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-2.5 sm:px-3 text-xs font-semibold cursor-pointer ${
                showMemory
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Brain className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Memory</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSettings((prev) => !prev);
                setShowMemory(false);
                setShowCatalog(false);
              }}
              aria-expanded={showSettings}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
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

        {showCatalog && assistantMode === 'business' && (
          <BusinessCatalogPanel
            catalog={catalog}
            currency={currency}
            onCatalogChange={setCatalog}
            onQuickPrompt={(text) => void sendMessage(text)}
          />
        )}

        {showMemory && (
          <div
            data-testid="assistant-memory-panel"
            className="px-4 pb-4 pt-3 sm:px-6 sm:pb-5 border-t border-slate-200 bg-slate-50/70 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  Learned Memory &amp; Community Trends
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Personal tastes stay private to you. Anonymized favorites help improve future recommendations for everyone.
                </p>
              </div>
              {userMemory && (
                <button
                  type="button"
                  disabled={clearingMemory}
                  onClick={() => void handleClearMemory()}
                  className="min-h-[36px] shrink-0 inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear my memory
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                <div className="text-[11px] font-semibold text-slate-800">Your Learned Profile</div>
                {userMemory ? (
                  <div className="space-y-1.5 text-xs text-slate-600">
                    {userMemory.preferredName && (
                      <p>Name: <span className="font-medium text-slate-900">{userMemory.preferredName}</span></p>
                    )}
                    {userMemory.favoriteGenres.length > 0 && (
                      <p>Genres: <span className="font-medium text-slate-900">{userMemory.favoriteGenres.join(', ')}</span></p>
                    )}
                    {userMemory.favoritePlatforms.length > 0 && (
                      <p>Platforms: <span className="font-medium text-slate-900">{userMemory.favoritePlatforms.join(', ')}</span></p>
                    )}
                    {userMemory.favoriteLanguages.length > 0 && (
                      <p>Languages: <span className="font-medium text-slate-900">{userMemory.favoriteLanguages.join(', ')}</span></p>
                    )}
                    {userMemory.likedShows.length > 0 && (
                      <p>Loved shows: <span className="font-medium text-slate-900">{userMemory.likedShows.slice(0, 6).join(', ')}</span></p>
                    )}
                    {userMemory.interests.length > 0 && (
                      <p>Interests: <span className="font-medium text-slate-900">{userMemory.interests.slice(0, 5).join(', ')}</span></p>
                    )}
                    {userMemory.recentEmotions.length > 0 && (
                      <p>Recent moods: <span className="font-medium text-slate-900">{[...new Set(userMemory.recentEmotions.slice(-4))].map((e) => EMOTION_LABELS[e]).join(', ')}</span></p>
                    )}
                    {!userMemory.preferredName &&
                      userMemory.favoriteGenres.length === 0 &&
                      userMemory.favoritePlatforms.length === 0 &&
                      userMemory.likedShows.length === 0 &&
                      userMemory.interests.length === 0 && (
                        <p className="text-slate-400">Chat about shows, moods, or topics and I’ll start remembering what you like.</p>
                      )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">No personal preferences saved yet — tell me what you enjoy watching or reading!</p>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                <div className="text-[11px] font-semibold text-slate-800">Shared Community Knowledge</div>
                {sharedKnowledge && (sharedKnowledge.popularShows.length > 0 || sharedKnowledge.topTopics.length > 0 || sharedKnowledge.communityTips.length > 0) ? (
                  <div className="space-y-1.5 text-xs text-slate-600">
                    {sharedKnowledge.popularShows.length > 0 && (
                      <p>Popular shows: <span className="font-medium text-slate-900">{sharedKnowledge.popularShows.slice(0, 5).map((s) => s.title).join(', ')}</span></p>
                    )}
                    {sharedKnowledge.topGenres.length > 0 && (
                      <p>Trending genres: <span className="font-medium text-slate-900">{sharedKnowledge.topGenres.slice(0, 4).map((g) => g.name).join(', ')}</span></p>
                    )}
                    {sharedKnowledge.topTopics.length > 0 && (
                      <p>Hot topics: <span className="font-medium text-slate-900">{sharedKnowledge.topTopics.slice(0, 4).map((t) => t.name).join(', ')}</span></p>
                    )}
                    {sharedKnowledge.communityTips.length > 0 && (
                      <p>Shared tip: <span className="font-medium text-slate-900">{sharedKnowledge.communityTips[0].text}</span></p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">As people chat, popular shows, genres, and safe tips will appear here to help future conversations.</p>
                )}
              </div>
            </div>

            {/* Privacy-Safe Weighted Context Graph Summary */}
            <div
              data-testid="context-graph-card"
              className="rounded-xl border border-emerald-200 bg-white p-3.5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Network className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="text-[11px] font-semibold text-slate-900">
                      Context Graph Summary (Zero Raw Text)
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Learns only abstract topics, tone, and outcomes — no personal details or original messages are stored.
                    </p>
                  </div>
                </div>
                {contextGraph && contextGraph.totalInteractions > 0 && (
                  <button
                    type="button"
                    disabled={clearingGraph}
                    onClick={() => void handleClearContextGraph()}
                    className="min-h-[32px] shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                  >
                    Clear graph
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-800 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                {contextGraph?.summary ||
                  'No context signals learned yet. Only abstract topics and outcomes are kept — never raw text.'}
              </p>

              {contextGraph && contextGraph.totalInteractions > 0 && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600">
                  <span>
                    Responsiveness weight:{' '}
                    <span className="font-semibold text-emerald-800 tabular-nums">
                      {contextGraph.responsivenessWeight.toFixed(2)}
                    </span>
                  </span>
                  {contextGraph.nextPredictions.length > 0 && (
                    <span>
                      Likely next:{' '}
                      <span className="font-medium text-slate-900">
                        {contextGraph.nextPredictions
                          .map((p) => `${p.label} (${Math.round(p.probability * 100)}%)`)
                          .join(' · ')}
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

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
        {/* Compact Privacy & Human-Takeover Control Strip */}
        <div className="px-3.5 py-2 sm:px-6 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-slate-600">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              Auto-reply:{' '}
              <span className={privacyStatus?.autoReplyEnabled === false ? 'text-amber-700' : 'text-emerald-700'}>
                {privacyStatus?.autoReplyEnabled === false ? 'OFF' : 'ON'}
              </span>
            </span>
            <span className="text-slate-300">·</span>
            <span>
              E2E key:{' '}
              <span className="font-medium text-slate-800">
                {privacyStatus?.encryption.unlocked
                  ? `Locked (${privacyStatus.encryption.fingerprint})`
                  : privacyStatus?.encryption.enabled
                    ? 'Configured'
                    : 'Not set'}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={togglingTakeover}
              onClick={() => void handleToggleTakeover()}
              className={`min-h-[32px] inline-flex items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                isCurrentChatPaused
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {isCurrentChatPaused ? (
                <>
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Resume Bot</span>
                </>
              ) : (
                <>
                  <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>I Replied (Pause Bot)</span>
                </>
              )}
            </button>
          </div>
        </div>
        <div
          ref={messagesContainerRef}
          data-testid="assistant-messages"
          className="px-3.5 pt-3.5 pb-5 sm:px-6 sm:pt-4 sm:pb-6 space-y-3 min-h-[220px] max-h-[40dvh] sm:min-h-[320px] sm:max-h-[440px] overflow-y-auto bg-slate-50/60"
        >
          {messages.map((msg, idx) => {
            if (msg.role === 'system_skip') {
              return (
                <div
                  key={msg.id}
                  data-role="system_skip"
                  className="flex items-center justify-center py-0.5"
                >
                  <p className="text-[11px] text-slate-500 italic">
                    {msg.text}
                    {typeof msg.analysisScore === 'number' && (
                      <span className="ml-1.5 not-italic tabular-nums text-slate-400">
                        (score {msg.analysisScore.toFixed(2)})
                      </span>
                    )}
                  </p>
                </div>
              );
            }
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
                      {!isUser && (msg.topic && msg.topic !== 'chat' && msg.topic !== 'social' ? (
                        <span className="font-medium text-emerald-700">
                          {TOPIC_LABELS[msg.topic]}
                        </span>
                      ) : msg.moment ? (
                        <span className="font-medium text-emerald-700">
                          {MOMENT_LABELS[msg.moment]}
                        </span>
                      ) : null)}
                      {!isUser && msg.emotion && msg.emotion !== 'neutral' && (
                        <span className="text-slate-500">Mood: {EMOTION_LABELS[msg.emotion]}</span>
                      )}
                      {!isUser && msg.language && (
                        <span className="text-slate-500">{LANG_LABELS[msg.language]}</span>
                      )}
                      {!isUser && msg.matchMethod && msg.matchMethod !== 'fallback' && !msg.topic?.match(/ott|news|gk/) && (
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
            {activeQuickPrompts.map((chip) => (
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
