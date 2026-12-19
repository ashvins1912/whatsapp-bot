import { calibrateDecisionConfidence, hasNegatedCue } from './contextComposer';

export type SpeechAct =
  | 'emoji_reaction'
  | 'punctuation_noise'
  | 'backchannel'
  | 'acknowledgement'
  | 'closed_statement'
  | 'closing_farewell'
  | 'greeting'
  | 'wish'
  | 'gratitude'
  | 'question'
  | 'knowledge_request'
  | 'news_request'
  | 'ott_request'
  | 'refinement'
  | 'emotion_share'
  | 'transactional'
  | 'open_statement';

export type ResponseGateReason =
  | 'EMOJI_ONLY'
  | 'PUNCTUATION_ONLY'
  | 'FILLER_NOISE'
  | 'CLOSED_STATEMENT'
  | 'ACKNOWLEDGEMENT_ONLY'
  | 'CLOSING_FOLLOWUP'
  | 'LOW_CONVERSATIONAL_WEIGHT'
  | 'USER_RESPONDED_TAKEOVER'
  | 'AUTO_REPLY_PAUSED'
  | 'CHAT_PAUSED'
  | 'QUESTION_DETECTED'
  | 'DIRECT_ANSWER_TO_QUESTION'
  | 'SOCIAL_MOMENT'
  | 'EMOTION_SHARE'
  | 'KNOWLEDGE_QUERY'
  | 'NEWS_QUERY'
  | 'OTT_QUERY'
  | 'TRANSACTIONAL_BUSINESS'
  | 'OPEN_CONVERSATION';

export interface AnalyzerPassBreakdown {
  structural: number;
  speechAct: number;
  informationNeed: number;
  intentEnsemble: number;
  discourseContext: number;
  policyGate: number;
}

export interface GroundednessReport {
  score: number; // 0..1
  hasVerifiedSource: boolean;
  requiresFactCheck: boolean;
  safeToRespond: boolean;
}

export interface ConversationAnalysisResult {
  shouldReply: boolean;
  reason: ResponseGateReason;
  speechAct: SpeechAct;
  conversationalScore: number;
  hasBusinessSignal: boolean;
  allowBusinessOptions: boolean;
  allowBusinessFallback: boolean;
  allowBusinessTools: boolean;
  isEmojiOnly: boolean;
  isClosedStatement: boolean;
  explanation: string;
  passScores: AnalyzerPassBreakdown;
  grounding?: GroundednessReport;
  adaptiveThreshold?: number;
  calibratedConfidence?: number;
}

export interface AnalyzeMessageInput {
  text: string;
  businessMode?: 'general' | 'support' | 'ecommerce' | 'booking' | 'sales' | 'hospitality';
  activeTopic?: string | null;
  lastAssistantMessage?: string | null;
  lastUserMoment?: string | null;
  hasNewsIntent?: boolean;
  hasOttIntent?: boolean;
  hasGkMatch?: boolean;
  hasCatalogMatch?: boolean;
  socialMoment?: string | null;
  socialConfidence?: number;
  keywordConfidence?: number;
  hasMatchedBusinessRule?: boolean;
  ownerAlreadyReplied?: boolean;
  autoReplyPaused?: boolean;
  chatPaused?: boolean;
  /** Learned 0..1 responsiveness prior from the privacy-safe context graph */
  graphResponsivenessWeight?: number;
}

// Comprehensive Unicode emoji regex covering ZWJ sequences, variation selectors,
// skin-tone modifiers, keycaps, and regional-indicator flags.
const EMOJI_CLUSTER_RE =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)/gu;

const PURE_PUNCTUATION_RE = /^[\s.,!?;:'"`~@#$%^&*()_+\-=[\]{}|\\/<>…•·—–]+$/;

const CLOSED_ACK_TOKENS = new Set([
  'ok', 'okay', 'okey', 'okie', 'okk', 'okkk', 'k', 'kk', 'kkk',
  'hmm', 'hm', 'hmmm', 'hmmmm', 'mhm', 'uh', 'uhh', 'uhm', 'umm', 'um', 'er',
  'oh', 'ohh', 'ohhh', 'ah', 'ahh', 'aha', 'aah', 'ooh', 'oops', 'oof',
  'yep', 'yup', 'yeah', 'yea', 'yes', 'y', 'ya', 'yah', 'sure', 'fine', 'alright',
  'aight', 'cool', 'nice', 'great', 'good', 'gud', 'gd', 'best', 'super', 'superb',
  'awesome', 'amazing', 'sweet', 'perfect', 'done', 'noted', 'seen', 'got', 'gotit',
  'understood', 'agreed', 'sorted', 'settled', 'right', 'true', 'exact', 'exactly',
  'fair', 'nope', 'nah', 'no', 'n', 'noo', 'nevermind', 'nvm', 'nothing', 'none',
  'whatever', 'leave', 'skip', 'later', 'maybe', 'lol', 'lmao', 'rofl', 'haha',
  'hehe', 'heh', 'xd', 'omg', 'wow', 'woah', 'whoa', 'brb', 'ttyl', 'gn', 'tc',
  'np', 'nw', 'gg', 'op', 'f', 'ty', 'thx', 'tnx', 'thnx', 'wlcm', 'bye',
  // Hinglish closed acknowledgements & fillers
  'ha', 'haa', 'haan', 'han', 'hanji', 'ji', 'acha', 'accha', 'achha', 'achhaa',
  'thik', 'theek', 'thk', 'sahi', 'badhiya', 'badiya', 'mast', 'ekdum', 'bilkul',
  'nahi', 'nai', 'na', 'mat', 'rehne', 'chalta', 'chalo', 'bas', 'kuch', 'koi',
  'samajh', 'gaya', 'gayi', 'ho', 'hua', 'done', 'okji', 'hanjii', 'hmji',
  'shukriya', 'dhanyavaad', 'dhanyawad', 'chhod', 'chodo', 'baad', 'mein', 'abhi',
  // Devanagari closed acknowledgements & fillers
  'ठीक', 'हाँ', 'हां', 'नहीं', 'अच्छा', 'शुक्रिया', 'धन्यवाद', 'बाय', 'समझ', 'जी', 'है',
]);

const CLOSED_PHRASES_RE =
  /^(?:ok(?:ay|ey|ie)?(?:\s+(?:ji|bro|bhai|yaar|boss|sir|ma'?am|dear|friend|thanks?|thank\s+you|cool|fine|done|great|good|got\s+it|noted))?|k{1,3}|hmm+|mhm+|oh+|ah+|got\s+it|noted(?:\s+thanks?)?|all\s+good|all\s+set|sounds?\s+good|fair\s+enough|no\s+worries|no\s+problem|no\s+thanks|nothing\s+(?:much|else|now)|never\s+mind|leave\s+it|forget\s+it|i\s+see|i\s+understand|makes?\s+sense|understood|copy\s+that|roger(?:\s+that)?|same\s+here|that'?s\s+(?:fine|good|ok|okay|cool|nice|great|all|it)|we'?re\s+good|i'?m\s+(?:good|fine|done|okay|ok|heading\s+out|going\s+to\s+sleep)|going\s+to\s+bed|talk\s+later|see\s+ya|catch\s+you\s+later|have\s+a\s+good\s+(?:day|night|one)|done(?:\s+deal)?|alright(?:\s+then)?|fine\s+by\s+me|ach?h?a+(?:\s+(?:ji|hai|th(?:ee|e|i)?k\s+hai|ok|okay|bhai|yaar))?|th(?:ee|e|i)?k\s+hai(?:\s+ji|\s+bhai|\s+yaar)?|sab\s+(?:th(?:ee|e|i)?k|badhiya|badiya|sahi)(?:\s+hai)?|sahi\s+hai|samajh\s+(?:gaya|gayi|aa\s+gaya)|kuch\s+nahi(?:\s+bas)?|koi\s+baat\s+nahi|bas\s+(?:itna\s+hi|yahi|th(?:ee|e|i)?k\s+hai)|chalo\s+(?:th(?:ee|e|i)?k\s+hai|bye|phir)|baad\s+mein\s+baat|abhi\s+busy\s+hoon|haan?\s+(?:ji|th(?:ee|e|i)?k\s+hai|ok|okay|sahi\s+hai|bhai|yaar)?|ji\s+(?:ha|haan|ok|okay|th(?:ee|e|i)?k\s+hai|bilkul)?|nahi\s+(?:shukriya|thanks?|bas|kuch\s+nahi)|rehne\s+do|chhod\s+do|ha+ha+|he+he+|lo+l+|lm+a+o+|ठीक\s+है|अच्छा\s+जी|हाँ\s+जी|हां\s+जी|समझ\s+गया|समझ\s+गई|शुक्रिया|धन्यवाद|बाय)[.!,\s]*$/i;

const SHORT_CLOSING_RE =
  /^(?:bye+|good\s*bye|gn|good\s*night|tc|take\s+care|thanks?|thank\s+you|thx|thnx|tysm|shukriya|dhanyavaad|dhanyawad|alvida|ok\s+bye|bye\s+bye|bye\s+ji|bye\s+bhai|bye\s+yaar|शुक्रिया|धन्यवाद|बाय|अलविदा)[.!,\s]*$/i;

const EXPLICIT_BUSINESS_RE =
  /\b(price|pricing|cost|rate|rates|fee|fees|quote|kimat|keemat|daam|precio|prix|plan|plans|subscription|order|ord[-#\s]?\d+|tracking|track\s+(?:my\s+)?order|delivery|deliver|dispatch|ship|shipping|refund|return|exchange|warranty|payment|pay\s+now|upi|qr\s+code|bank\s+transfer|invoice|receipt|cod|opening\s+hours|store\s+hours|shop\s+timing|address|location|book\s+(?:an?\s+)?appointment|reschedule|slot|discount|coupon|offer|buy|purchase)\b/i;

const QUESTION_WORD_RE =
  /\b(what|why|how|when|where|which|who|whose|whom|can\s+you|could\s+you|would\s+you|will\s+you|do\s+you|did\s+you|is\s+there|are\s+there|should\s+i|kya|kyun|kyu|kaise|kaisi|kab|kahan|kaha|kaun|kitne|kitna|kitni|kis|kisko|kisme|batao|bataiye|btaiye|btao|samjhao|explain|describe|define|suggest|recommend|find|search|share|show|dikhao|dikhaye|tell\s+me|help\s+me|list|give\s+me)\b/i;

const DEVANAGARI_QUESTION_RE =
  /(?:^|[\s.,!?;:])(?:क्या|कैसे|क्यों|कब|कहाँ|कहां|कौन|कितना|कितने|कितनी|बताओ|बताइए|समझाओ)(?=$|[\s.,!?;:?])/u;

const EMOTION_DISCLOSURE_RE =
  /\b(stressed|stress|anxious|overwhelmed|tension|pareshan|worried|sad|lonely|down|upset|mood\s+off|dukhi|heartbroken|feeling\s+low|tired|exhausted|sleepy|thak|bored|boring|bore\s+ho|frustrated|angry|irritated|gussa|excited|thrilled|super\s+happy|hyped|miss\s+you|scared|nervous|confused|stuck|happy\s+today|feeling\s+great|feeling\s+good|rough\s+day|long\s+day|bad\s+day)\b/i;

const AFFIRMATIVE_REPLY_RE =
  /^(?:yes|yeah|yep|yup|sure|please|pls|plz|haan|ha|hanji|ji|bilkul|of\s+course|definitely|go\s+ahead|okay\s+sure|ok\s+sure|tell\s+me|show\s+me|batao|bataiye|zaroor|kardo|kar\s+do|dikhao)[.!,\s]*$/i;

const SHORT_TOPIC_ANSWER_RE =
  /^(?:hindi|english|korean|k[\s-]?drama|south|south\s+indian|malayalam|tamil|telugu|netflix|prime|prime\s+video|hotstar|jiohotstar|sonyliv|zee5|apple\s*tv\+?|comedy|thriller|horror|romance|romantic|sci[\s-]?fi|mystery|crime|drama|action|documentary|feel[\s-]?good|lighter|darker|funny|india|world|both|either)[.!,\s]*$/i;

const ASSISTANT_ASKED_QUESTION_RE =
  /\?\s*$/;

const ASSISTANT_CLOSED_RE =
  /\b(bye|goodbye|take\s+care|see\s+you|catch\s+you\s+later|alvida|phir\s+milte|you'?re\s+very\s+welcome|anytime\s+at\s+all|my\s+pleasure|glad\s+i\s+could|have\s+a\s+(?:great|wonderful|nice)\s+(?:day|night)|sweet\s+dreams|apna\s+(?:dhyaan|khayal)\s+rakhna)\b/i;

const SOCIAL_NON_SILENCE_MOMENTS = new Set([
  'greeting',
  'birthday_wish',
  'celebration_wish',
  'identity',
  'wellbeing',
  'compliment',
  'gratitude',
  'farewell',
]);

// Bounded LRU memo caches to optimize repeated analysis reads
const MAX_ANALYZER_CACHE = 256;
const emojiOnlyCache = new Map<string, boolean>();
const closedStmtCache = new Map<string, boolean>();

function memoGet(cache: Map<string, boolean>, key: string): boolean | undefined {
  const val = cache.get(key);
  if (val === undefined) return undefined;
  // True LRU promotion: move recently accessed entry to the tail
  cache.delete(key);
  cache.set(key, val);
  return val;
}

function memoSet(cache: Map<string, boolean>, key: string, value: boolean): boolean {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_ANALYZER_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
  return value;
}

/**
 * Strips all Unicode emoji sequences and variation selectors from a string.
 */
export function stripEmojisFromText(raw: string): string {
  return raw
    .replace(EMOJI_CLUSTER_RE, '')
    .replace(/[\u200D\uFE0E\uFE0F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true when a message contains at least one emoji and NO letters,
 * numbers, or meaningful text content (handles single emoji, repeated emojis,
 * skin tones, flags, hearts, ZWJ families, and surrounding punctuation/spaces).
 */
export function isEmojiOnlyMessage(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const cached = memoGet(emojiOnlyCache, trimmed);
  if (cached !== undefined) return cached;
  const hasEmoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}/u.test(trimmed);
  if (!hasEmoji) return memoSet(emojiOnlyCache, trimmed, false);
  const withoutEmoji = stripEmojisFromText(trimmed);
  if (!withoutEmoji) return memoSet(emojiOnlyCache, trimmed, true);
  // Emoji + trailing punctuation like "👍." or "😂!!" is still purely an emoji reaction
  return memoSet(emojiOnlyCache, trimmed, PURE_PUNCTUATION_RE.test(withoutEmoji));
}

/**
 * Returns true when a message consists purely of punctuation, dots, or symbols.
 */
export function isPunctuationOrSymbolOnly(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return PURE_PUNCTUATION_RE.test(trimmed);
}

/**
 * Returns true when text has explicit, non-negated transactional/commerce intent.
 */
export function hasSubstantiveBusinessSignal(raw: string): boolean {
  const trimmed = raw.trim();
  if (!EXPLICIT_BUSINESS_RE.test(trimmed)) return false;
  // Ignore negated mentions like "no order issue, just saying hi"
  return !hasNegatedCue(trimmed, EXPLICIT_BUSINESS_RE);
}

/**
 * Checks whether a message is a closed conversational statement, filler, or
 * bare acknowledgement (English + Hinglish + Devanagari) that normally shouldn't
 * receive a robotic auto-reply.
 */
export function isClosedStatementOrBackchannel(raw: string): boolean {
  const key = raw.trim();
  if (!key) return true;
  const cached = memoGet(closedStmtCache, key);
  if (cached !== undefined) return cached;

  const stripped = stripEmojisFromText(key)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return memoSet(closedStmtCache, key, true);
  if (CLOSED_PHRASES_RE.test(stripped)) return memoSet(closedStmtCache, key, true);

  const tokens = stripped.split(' ').filter(Boolean);
  if (tokens.length <= 3 && tokens.every((tok) => CLOSED_ACK_TOKENS.has(tok) || CLOSED_ACK_TOKENS.has(tok.replace(/(.)\1+/g, '$1')))) {
    return memoSet(closedStmtCache, key, true);
  }
  return memoSet(closedStmtCache, key, false);
}

function clamp01(n: number): number {
  return Number(Math.max(0, Math.min(1, n)).toFixed(3));
}

function computeLexicalDensity(text: string): number {
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return 0;
  const meaningful = tokens.filter((t) => t.length >= 3 && !CLOSED_ACK_TOKENS.has(t));
  return clamp01(meaningful.length / Math.max(1, tokens.length));
}

/**
 * 6-Pass Multi-Algorithm Conversation Analyzer & Response Gate:
 *
 * Pass 1: Structural & Unicode Segmentation (emoji-only, punctuation, noise, lexical density)
 * Pass 2: Speech-Act & Closed-Statement Classification (English + Hinglish + Devanagari)
 * Pass 3: Question & Information-Need Scoring (WH-words, imperatives, `?`, topic richness)
 * Pass 4: Hybrid Intent Ensemble Weighting (News, OTT, GK, Social, Transactional signals)
 * Pass 5: Discourse Context & Turn-Transition Scoring (open question answers vs post-close silence)
 * Pass 6: Realism & Business-Isolation Policy Gate (hard silence + zero business leakage in General mode)
 */
export function analyzeConversationMessage(
  input: AnalyzeMessageInput
): ConversationAnalysisResult {
  const raw = (input.text || '').trim();
  const businessMode = input.businessMode || 'general';
  const isGeneralMode = businessMode === 'general';
  const hasBusinessSignal = hasSubstantiveBusinessSignal(raw);

  // Business-isolation guarantees: NEVER allow business buttons, fallbacks, or
  // tools in General mode — even if a user sends emojis, chat, or random text.
  const allowBusinessOptions = !isGeneralMode;
  const allowBusinessFallback = !isGeneralMode;
  const allowBusinessTools = !isGeneralMode && hasBusinessSignal;

  // ── Pass 0: Human Takeover & Global Auto-Reply Pause Gate ───────────────────
  // Always respect owner control in BOTH General and Business modes before doing any work.
  if (input.autoReplyPaused || input.ownerAlreadyReplied || input.chatPaused) {
    const gateReason: ResponseGateReason = input.autoReplyPaused
      ? 'AUTO_REPLY_PAUSED'
      : input.ownerAlreadyReplied
        ? 'USER_RESPONDED_TAKEOVER'
        : 'CHAT_PAUSED';
    return {
      shouldReply: false,
      reason: gateReason,
      speechAct: 'open_statement',
      conversationalScore: 0,
      hasBusinessSignal,
      allowBusinessOptions: false,
      allowBusinessFallback: false,
      allowBusinessTools: false,
      isEmojiOnly: false,
      isClosedStatement: false,
      explanation:
        gateReason === 'AUTO_REPLY_PAUSED'
          ? 'Auto-reply is paused — bot stays silent until turned back on.'
          : gateReason === 'USER_RESPONDED_TAKEOVER'
            ? 'You already responded in this chat — bot stepped back so it does not talk over you.'
            : 'This chat is paused — bot stays silent until resumed.',
      passScores: {
        structural: 0,
        speechAct: 0,
        informationNeed: 0,
        intentEnsemble: 0,
        discourseContext: 0,
        policyGate: 0,
      },
      grounding: {
        score: 1,
        hasVerifiedSource: false,
        requiresFactCheck: false,
        safeToRespond: false,
      },
      calibratedConfidence: 0,
    };
  }

  // Empty / whitespace
  if (!raw) {
    return {
      shouldReply: false,
      reason: 'FILLER_NOISE',
      speechAct: 'punctuation_noise',
      conversationalScore: 0,
      hasBusinessSignal: false,
      allowBusinessOptions,
      allowBusinessFallback,
      allowBusinessTools: false,
      isEmojiOnly: false,
      isClosedStatement: true,
      explanation: 'Empty message — stay silent.',
      passScores: {
        structural: 0,
        speechAct: 0,
        informationNeed: 0,
        intentEnsemble: 0,
        discourseContext: 0,
        policyGate: 0,
      },
      grounding: {
        score: 1,
        hasVerifiedSource: false,
        requiresFactCheck: false,
        safeToRespond: false,
      },
      calibratedConfidence: 0,
    };
  }

  // ── Pass 1: Structural & Unicode Segmentation ───────────────────────────────
  const emojiOnly = isEmojiOnlyMessage(raw);
  const punctuationOnly = !emojiOnly && isPunctuationOrSymbolOnly(raw);
  const textWithoutEmoji = stripEmojisFromText(raw);
  const lowerClean = textWithoutEmoji.toLowerCase();
  const tokens = lowerClean.replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);
  const lexicalDensity = computeLexicalDensity(textWithoutEmoji);
  const hasWordContent = tokens.length > 0 && tokens.some((t) => /[\p{L}\p{N}]/u.test(t));

  let structuralScore = 0;
  if (emojiOnly || punctuationOnly || !hasWordContent) {
    structuralScore = 0.02;
  } else if (tokens.length === 1 && tokens[0].length <= 2) {
    structuralScore = 0.14;
  } else {
    structuralScore = clamp01(0.28 + lexicalDensity * 0.48 + Math.min(0.24, tokens.length * 0.04));
  }

  // ── Pass 2: Speech-Act & Closed-Statement Classification ────────────────────
  const isClosed = !emojiOnly && !punctuationOnly && isClosedStatementOrBackchannel(textWithoutEmoji);
  const isQuestion =
    raw.includes('?') ||
    QUESTION_WORD_RE.test(lowerClean) ||
    DEVANAGARI_QUESTION_RE.test(textWithoutEmoji);
  const rawEmotionHit = EMOTION_DISCLOSURE_RE.test(lowerClean);
  const isEmotionShare = rawEmotionHit && !hasNegatedCue(lowerClean, EMOTION_DISCLOSURE_RE);
  const isShortClosing = SHORT_CLOSING_RE.test(lowerClean);
  const isAffirmative = AFFIRMATIVE_REPLY_RE.test(lowerClean);
  const isShortTopicAnswer = SHORT_TOPIC_ANSWER_RE.test(lowerClean);

  let speechAct: SpeechAct = 'open_statement';
  let speechActScore = 0.52;

  if (emojiOnly) {
    speechAct = 'emoji_reaction';
    speechActScore = 0.02;
  } else if (punctuationOnly || !hasWordContent) {
    speechAct = 'punctuation_noise';
    speechActScore = 0.01;
  } else if (hasBusinessSignal) {
    speechAct = 'transactional';
    speechActScore = 0.94;
  } else if (input.hasNewsIntent) {
    speechAct = 'news_request';
    speechActScore = 0.96;
  } else if (input.hasOttIntent) {
    speechAct = 'ott_request';
    speechActScore = 0.95;
  } else if (input.hasGkMatch) {
    speechAct = 'knowledge_request';
    speechActScore = 0.94;
  } else if (input.socialMoment === 'birthday_wish' || input.socialMoment === 'celebration_wish') {
    speechAct = 'wish';
    speechActScore = 0.95;
  } else if (input.socialMoment === 'greeting') {
    speechAct = 'greeting';
    speechActScore = 0.88;
  } else if (input.socialMoment === 'gratitude') {
    speechAct = 'gratitude';
    speechActScore = 0.62;
  } else if (input.socialMoment === 'farewell') {
    speechAct = 'closing_farewell';
    speechActScore = 0.45;
  } else if (isShortClosing) {
    speechAct = 'closing_farewell';
    speechActScore = 0.25;
  } else if (isClosed && !isQuestion && !isEmotionShare) {
    if (tokens.length <= 1 && /^(?:hmm+|hm+|oh+|ah+|mhm+|um+|uh+)$/i.test(tokens[0] || '')) {
      speechAct = 'backchannel';
      speechActScore = 0.05;
    } else if (/^(?:ok|okay|okey|okie|k|kk|noted|got\s+it|seen|done|understood|alright|fine|sure|haan|ha|ji|accha|achha|acha|thik|theek|sahi)/i.test(lowerClean)) {
      speechAct = 'acknowledgement';
      speechActScore = 0.08;
    } else {
      speechAct = 'closed_statement';
      speechActScore = 0.1;
    }
  } else if (isQuestion) {
    speechAct = 'question';
    speechActScore = 0.9;
  } else if (isEmotionShare) {
    speechAct = 'emotion_share';
    speechActScore = 0.86;
  } else if (input.socialMoment && SOCIAL_NON_SILENCE_MOMENTS.has(input.socialMoment)) {
    speechAct = input.socialMoment === 'wellbeing' ? 'question' : 'greeting';
    speechActScore = 0.84;
  } else if (tokens.length <= 2 && lexicalDensity < 0.35) {
    speechAct = 'closed_statement';
    speechActScore = 0.16;
  }

  // ── Pass 3: Question & Information-Need Scoring ─────────────────────────────
  let infoNeedScore = 0.25;
  if (emojiOnly || punctuationOnly) infoNeedScore = 0;
  else if (isQuestion) infoNeedScore = 0.92;
  else if (input.hasNewsIntent || input.hasOttIntent || input.hasGkMatch) infoNeedScore = 0.94;
  else if (hasBusinessSignal) infoNeedScore = 0.9;
  else if (isEmotionShare) infoNeedScore = 0.78;
  else if (isClosed) infoNeedScore = 0.05;
  else if (tokens.length >= 4 && lexicalDensity >= 0.45) infoNeedScore = 0.68;
  else if (tokens.length >= 3 && lexicalDensity >= 0.34) infoNeedScore = 0.56;
  else infoNeedScore = clamp01(0.18 + lexicalDensity * 0.4);

  // ── Pass 4: Hybrid Intent Ensemble Weighting ────────────────────────────────
  const intentEnsembleScore = clamp01(
    Math.max(
      input.hasNewsIntent ? 0.96 : 0,
      input.hasOttIntent ? 0.95 : 0,
      input.hasGkMatch ? 0.94 : 0,
      hasBusinessSignal ? 0.93 : 0,
      input.socialMoment && input.socialMoment !== 'open_chat'
        ? Math.min(0.92, input.socialConfidence ?? 0.85)
        : 0,
      !isGeneralMode && input.hasMatchedBusinessRule
        ? Math.min(0.9, input.keywordConfidence ?? 0.8)
        : 0,
      isQuestion ? 0.84 : 0,
      isEmotionShare ? 0.8 : 0,
      !isClosed && !emojiOnly && !punctuationOnly && tokens.length >= 4 && lexicalDensity >= 0.4
        ? 0.66
        : 0
    )
  );

  // ── Pass 5: Discourse Context & Turn-Transition Scoring ─────────────────────
  const priorAssistant = (input.lastAssistantMessage || '').trim();
  const assistantAskedOpenQuestion = Boolean(priorAssistant && ASSISTANT_ASKED_QUESTION_RE.test(priorAssistant));
  const assistantJustClosed = Boolean(priorAssistant && ASSISTANT_CLOSED_RE.test(priorAssistant));
  const answeringAssistantQuestion =
    assistantAskedOpenQuestion &&
    !emojiOnly &&
    !punctuationOnly &&
    (isAffirmative || isShortTopicAnswer || (tokens.length >= 2 && !isClosed));

  let discourseScore = 0.5;
  if (emojiOnly || punctuationOnly) {
    discourseScore = 0.02;
  } else if (answeringAssistantQuestion) {
    discourseScore = 0.92;
  } else if (assistantJustClosed && (isClosed || isShortClosing || input.socialMoment === 'gratitude' || input.socialMoment === 'farewell')) {
    discourseScore = 0.05;
  } else if (isClosed && !assistantAskedOpenQuestion) {
    discourseScore = 0.08;
  } else if (input.activeTopic && input.activeTopic !== 'chat' && !isClosed) {
    discourseScore = 0.78;
  }

  // ── Pass 6: Weighted Synthesis & Policy Gate ────────────────────────────────
  const weightedScore = clamp01(
    structuralScore * 0.14 +
      speechActScore * 0.28 +
      infoNeedScore * 0.22 +
      intentEnsembleScore * 0.22 +
      discourseScore * 0.14
  );

  // Hard deterministic silence rules (human-like realism)
  if (emojiOnly) {
    return {
      shouldReply: false,
      reason: 'EMOJI_ONLY',
      speechAct: 'emoji_reaction',
      conversationalScore: Math.min(weightedScore, 0.08),
      hasBusinessSignal: false,
      allowBusinessOptions,
      allowBusinessFallback,
      allowBusinessTools: false,
      isEmojiOnly: true,
      isClosedStatement: true,
      explanation: 'Pure emoji reaction — stay quiet like a real person instead of replying.',
      passScores: {
        structural: structuralScore,
        speechAct: speechActScore,
        informationNeed: infoNeedScore,
        intentEnsemble: intentEnsembleScore,
        discourseContext: discourseScore,
        policyGate: 0,
      },
      grounding: {
        score: 1,
        hasVerifiedSource: false,
        requiresFactCheck: false,
        safeToRespond: false,
      },
      calibratedConfidence: 0,
    };
  }

  if (punctuationOnly || !hasWordContent) {
    return {
      shouldReply: false,
      reason: 'PUNCTUATION_ONLY',
      speechAct: 'punctuation_noise',
      conversationalScore: Math.min(weightedScore, 0.05),
      hasBusinessSignal: false,
      allowBusinessOptions,
      allowBusinessFallback,
      allowBusinessTools: false,
      isEmojiOnly: false,
      isClosedStatement: true,
      explanation: 'Symbols or punctuation only — no conversational meaning to reply to.',
      passScores: {
        structural: structuralScore,
        speechAct: speechActScore,
        informationNeed: infoNeedScore,
        intentEnsemble: intentEnsembleScore,
        discourseContext: discourseScore,
        policyGate: 0,
      },
      grounding: {
        score: 1,
        hasVerifiedSource: false,
        requiresFactCheck: false,
        safeToRespond: false,
      },
      calibratedConfidence: 0,
    };
  }

  // If the prior turn was already a closing send-off, do not ping-pong back on "ok"/"thanks"/"bye"
  if (
    assistantJustClosed &&
    !isQuestion &&
    !hasBusinessSignal &&
    !input.hasNewsIntent &&
    !input.hasOttIntent &&
    !input.hasGkMatch &&
    (isClosed || isShortClosing || input.socialMoment === 'farewell' || input.socialMoment === 'gratitude')
  ) {
    return {
      shouldReply: false,
      reason: 'CLOSING_FOLLOWUP',
      speechAct: speechAct === 'gratitude' ? 'gratitude' : 'closing_farewell',
      conversationalScore: Math.min(weightedScore, 0.14),
      hasBusinessSignal: false,
      allowBusinessOptions,
      allowBusinessFallback,
      allowBusinessTools: false,
      isEmojiOnly: false,
      isClosedStatement: true,
      explanation: 'Conversation already closed — staying silent avoids an unnatural reply loop.',
      passScores: {
        structural: structuralScore,
        speechAct: speechActScore,
        informationNeed: infoNeedScore,
        intentEnsemble: intentEnsembleScore,
        discourseContext: discourseScore,
        policyGate: 0,
      },
      grounding: {
        score: 1,
        hasVerifiedSource: false,
        requiresFactCheck: false,
        safeToRespond: false,
      },
      calibratedConfidence: 0,
    };
  }

  // Direct reply to an open question we just asked (e.g. "Hindi" / "thriller" / "yes")
  if (answeringAssistantQuestion && (isShortTopicAnswer || isAffirmative)) {
    const directScore = Math.max(weightedScore, 0.78);
    const directGrounding = 0.84;
    return {
      shouldReply: true,
      reason: 'DIRECT_ANSWER_TO_QUESTION',
      speechAct: input.activeTopic === 'ott' ? 'refinement' : 'open_statement',
      conversationalScore: directScore,
      hasBusinessSignal,
      allowBusinessOptions,
      allowBusinessFallback,
      allowBusinessTools,
      isEmojiOnly: false,
      isClosedStatement: false,
      explanation: 'Direct answer to the previous question — continue the conversation naturally.',
      passScores: {
        structural: structuralScore,
        speechAct: speechActScore,
        informationNeed: infoNeedScore,
        intentEnsemble: intentEnsembleScore,
        discourseContext: discourseScore,
        policyGate: 1,
      },
      grounding: {
        score: directGrounding,
        hasVerifiedSource: Boolean(input.hasOttIntent || input.hasGkMatch || input.hasNewsIntent),
        requiresFactCheck: false,
        safeToRespond: true,
      },
      calibratedConfidence: calibrateDecisionConfidence({
        analyzerScore: directScore,
        groundingScore: directGrounding,
        matchConfidence: input.socialConfidence ?? directScore,
        graphResponsivenessWeight: input.graphResponsivenessWeight,
      }),
    };
  }

  // Bare closed statements, fillers, and acknowledgements ("ok", "hmm", "got it", "noted", "acha", "thik hai", "lol")
  const explicitOverride =
    hasBusinessSignal ||
    Boolean(input.hasNewsIntent) ||
    Boolean(input.hasOttIntent) ||
    Boolean(input.hasGkMatch) ||
    isQuestion ||
    isEmotionShare ||
    Boolean(input.socialMoment && input.socialMoment !== 'open_chat' && input.socialMoment !== 'farewell' && input.socialMoment !== 'gratitude');

  if (isClosed && !explicitOverride) {
    const isFiller = speechAct === 'backchannel';
    const isAck = speechAct === 'acknowledgement';
    return {
      shouldReply: false,
      reason: isFiller ? 'FILLER_NOISE' : isAck ? 'ACKNOWLEDGEMENT_ONLY' : 'CLOSED_STATEMENT',
      speechAct,
      conversationalScore: Math.min(weightedScore, 0.19),
      hasBusinessSignal: false,
      allowBusinessOptions,
      allowBusinessFallback,
      allowBusinessTools: false,
      isEmojiOnly: false,
      isClosedStatement: true,
      explanation: 'Closed statement or acknowledgement — no reply needed to keep chat natural.',
      passScores: {
        structural: structuralScore,
        speechAct: speechActScore,
        informationNeed: infoNeedScore,
        intentEnsemble: intentEnsembleScore,
        discourseContext: discourseScore,
        policyGate: 0,
      },
      grounding: {
        score: 1,
        hasVerifiedSource: false,
        requiresFactCheck: false,
        safeToRespond: false,
      },
      calibratedConfidence: 0,
    };
  }

  // High-confidence conversational signals
  let reason: ResponseGateReason = 'OPEN_CONVERSATION';
  if (input.hasNewsIntent) reason = 'NEWS_QUERY';
  else if (input.hasOttIntent) reason = 'OTT_QUERY';
  else if (input.hasGkMatch) reason = 'KNOWLEDGE_QUERY';
  else if (hasBusinessSignal) reason = 'TRANSACTIONAL_BUSINESS';
  else if (isEmotionShare) reason = 'EMOTION_SHARE';
  else if (isQuestion) reason = 'QUESTION_DETECTED';
  else if (input.socialMoment && input.socialMoment !== 'open_chat') reason = 'SOCIAL_MOMENT';

  // Bounded adaptive realism threshold driven by learned context-graph responsiveness.
  // Never weakens Pass 0, emoji, punctuation, closing, or closed-statement hard gates.
  const baseThreshold = isGeneralMode ? 0.46 : 0.42;
  const graphShift =
    typeof input.graphResponsivenessWeight === 'number' && Number.isFinite(input.graphResponsivenessWeight)
      ? Math.max(-0.06, Math.min(0.06, (0.72 - input.graphResponsivenessWeight) * 0.14))
      : 0;
  const threshold = Number(Math.max(0.38, Math.min(0.54, baseThreshold + graphShift)).toFixed(3));
  const shouldReply =
    explicitOverride ||
    weightedScore >= threshold ||
    (!isGeneralMode && Boolean(input.hasMatchedBusinessRule));

  const hasVerifiedSource = Boolean(
    input.hasNewsIntent ||
      input.hasOttIntent ||
      input.hasGkMatch ||
      (!isGeneralMode && (input.hasCatalogMatch || input.hasMatchedBusinessRule))
  );
  const requiresFactCheck = Boolean(
    (isQuestion || hasBusinessSignal) && !hasVerifiedSource
  );
  const groundingScore = clamp01(
    hasVerifiedSource
      ? 0.94
      : input.socialMoment && input.socialMoment !== 'open_chat'
        ? 0.86
        : isEmotionShare
          ? 0.82
          : requiresFactCheck
            ? 0.45
            : 0.68
  );

  const calibratedConfidence = shouldReply
    ? calibrateDecisionConfidence({
        analyzerScore: weightedScore,
        groundingScore,
        matchConfidence: Math.max(
          input.socialConfidence ?? 0,
          input.keywordConfidence ?? 0,
          hasVerifiedSource ? 0.94 : weightedScore
        ),
        graphResponsivenessWeight: input.graphResponsivenessWeight,
      })
    : 0;

  return {
    shouldReply,
    reason: shouldReply ? reason : 'LOW_CONVERSATIONAL_WEIGHT',
    speechAct,
    conversationalScore: weightedScore,
    hasBusinessSignal,
    allowBusinessOptions,
    allowBusinessFallback,
    allowBusinessTools,
    isEmojiOnly: false,
    isClosedStatement: !shouldReply,
    explanation: shouldReply
      ? `Conversational weight ${weightedScore.toFixed(2)} — reply naturally (${reason.toLowerCase().replace(/_/g, ' ')}).`
      : `Low conversational weight ${weightedScore.toFixed(2)} — staying silent feels more realistic.`,
    passScores: {
      structural: structuralScore,
      speechAct: speechActScore,
      informationNeed: infoNeedScore,
      intentEnsemble: intentEnsembleScore,
      discourseContext: discourseScore,
      policyGate: shouldReply ? 1 : 0,
    },
    grounding: {
      score: groundingScore,
      hasVerifiedSource,
      requiresFactCheck,
      safeToRespond: shouldReply,
    },
    adaptiveThreshold: threshold,
    calibratedConfidence,
  };
}
