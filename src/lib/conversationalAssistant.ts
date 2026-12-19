import type { KeywordRule } from './quotaRules';
import {
  charNgramDice,
  characterNgramDice,
  damerauLevenshteinSimilarity,
  jaroWinklerSimilarity,
  normalizeMatchingText,
  phoneticSkeleton,
  transliterateToPhoneticLatin,
} from './intelligentMatcher';
import {
  isEmojiOnlyMessage,
  isPunctuationOrSymbolOnly,
} from './conversationAnalyzer';

import { computeParaphraseSimilarity } from './contextComposer';

export type ConversationalMoment =
  | 'greeting'
  | 'birthday_wish'
  | 'celebration_wish'
  | 'gratitude'
  | 'wellbeing'
  | 'farewell'
  | 'identity'
  | 'compliment'
  | 'open_chat';

export type ConversationalMatchMethod =
  | 'exact'
  | 'regex'
  | 'phonetic_hinglish'
  | 'fuzzy_ensemble'
  | 'ngram_dice'
  | 'fallback';

export interface ConversationalMatchResult {
  moment: ConversationalMoment | null;
  confidence: number;
  matchedBy: ConversationalMatchMethod;
  matchedPhrase: string | null;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
  hinglishScore: number;
}

export interface ConversationalQuickReply {
  id: string;
  label: string;
  text: string;
}

export type AssistantTone =
  | 'warm_friendly'
  | 'casual_human'
  | 'professional_warm'
  | 'playful_witty';

export type AssistantEmojiStyle = 'none' | 'light' | 'expressive';

export interface AssistantPersonaConfig {
  assistantName: string;
  tone: AssistantTone;
  emojiStyle: AssistantEmojiStyle;
  customInstructions?: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  text: string;
  ts: number;
}

export const DEFAULT_ASSISTANT_PERSONA: AssistantPersonaConfig = {
  assistantName: 'Ashvin',
  tone: 'warm_friendly',
  emojiStyle: 'light',
  customInstructions: '',
};

export const ASSISTANT_TONE_OPTIONS: Array<{
  value: AssistantTone;
  label: string;
  description: string;
}> = [
  { value: 'warm_friendly', label: 'Warm & Friendly', description: 'Kind, approachable, like a thoughtful friend.' },
  { value: 'casual_human', label: 'Casual & Human', description: 'Relaxed everyday texting vibe.' },
  { value: 'professional_warm', label: 'Polite & Warm', description: 'Courteous and personal for customers.' },
  { value: 'playful_witty', label: 'Cheerful & Light', description: 'Upbeat with a natural touch of warmth.' },
];

export const ASSISTANT_EMOJI_OPTIONS: Array<{
  value: AssistantEmojiStyle;
  label: string;
}> = [
  { value: 'light', label: 'Light' },
  { value: 'none', label: 'None' },
  { value: 'expressive', label: 'Expressive' },
];

export function sanitizePersonaConfig(raw: unknown): AssistantPersonaConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ASSISTANT_PERSONA };
  }
  const obj = raw as Record<string, unknown>;
  const nameRaw = typeof obj.assistantName === 'string' ? obj.assistantName.trim() : '';
  const assistantName = (nameRaw || DEFAULT_ASSISTANT_PERSONA.assistantName).slice(0, 40);
  const toneValues: AssistantTone[] = [
    'warm_friendly',
    'casual_human',
    'professional_warm',
    'playful_witty',
  ];
  const tone = toneValues.includes(obj.tone as AssistantTone)
    ? (obj.tone as AssistantTone)
    : DEFAULT_ASSISTANT_PERSONA.tone;
  const emojiValues: AssistantEmojiStyle[] = ['none', 'light', 'expressive'];
  const emojiStyle = emojiValues.includes(obj.emojiStyle as AssistantEmojiStyle)
    ? (obj.emojiStyle as AssistantEmojiStyle)
    : DEFAULT_ASSISTANT_PERSONA.emojiStyle;
  const customInstructions =
    typeof obj.customInstructions === 'string'
      ? obj.customInstructions.trim().slice(0, 400)
      : '';

  return { assistantName, tone, emojiStyle, customInstructions };
}

// ============================================================================
// Hinglish / English SMS Shorthand & Elongation Canonicalizer
// ============================================================================

const SHORTHAND_MAP: Record<string, string> = {
  hbd: 'happy birthday',
  bday: 'birthday',
  "b'day": 'birthday',
  bdy: 'birthday',
  brthday: 'birthday',
  brithday: 'birthday',
  bithday: 'birthday',
  birthdy: 'birthday',
  hpy: 'happy',
  hapy: 'happy',
  hppy: 'happy',
  heppy: 'happy',
  jnm: 'janamdin',
  jnmdin: 'janamdin',
  janmdin: 'janamdin',
  janamdn: 'janamdin',
  congrtz: 'congratulations',
  congratz: 'congratulations',
  congrats: 'congratulations',
  congo: 'congratulations',
  cong: 'congratulations',
  mbrk: 'mubarak',
  mubrk: 'mubarak',
  mubrak: 'mubarak',
  bdhai: 'badhai',
  badai: 'badhai',
  gm: 'good morning',
  gud: 'good',
  gd: 'good',
  mrng: 'morning',
  mornng: 'morning',
  mroning: 'morning',
  evng: 'evening',
  evnng: 'evening',
  aftrn: 'afternoon',
  gn: 'good night',
  tc: 'take care',
  cya: 'see you',
  cu: 'see you',
  nmste: 'namaste',
  nmst: 'namaste',
  namste: 'namaste',
  namastey: 'namaste',
  hlo: 'hello',
  helo: 'hello',
  hllo: 'hello',
  hii: 'hi',
  heyya: 'hey',
  heya: 'hey',
  thx: 'thanks',
  thnx: 'thanks',
  thnks: 'thanks',
  thakns: 'thanks',
  tnx: 'thanks',
  tysm: 'thank you so much',
  ty: 'thank you',
  thanku: 'thank you',
  tnku: 'thank you',
  shukrya: 'shukriya',
  sukriya: 'shukriya',
  sukrya: 'shukriya',
  dhnyawad: 'dhanyavaad',
  dnyawad: 'dhanyavaad',
  dhanyawad: 'dhanyavaad',
  dhnyavad: 'dhanyavaad',
  hw: 'how',
  r: 'are',
  u: 'you',
  ur: 'your',
  kese: 'kaise',
  kesi: 'kaisi',
  kase: 'kaise',
  hal: 'haal',
  chl: 'chal',
  rha: 'raha',
  sb: 'sab',
  thik: 'theek',
  thk: 'theek',
  bht: 'bahut',
  bhut: 'bahut',
  bhot: 'bahut',
  acha: 'achha',
  accha: 'achha',
  bdiya: 'badhiya',
  bdhiya: 'badhiya',
  btao: 'batao',
  btaiye: 'bataiye',
  tm: 'tum',
  kon: 'kaun',
  mlte: 'milte',
  phr: 'phir',
  alwida: 'alvida',
  awsm: 'awesome',
  awsome: 'awesome',
  amzng: 'amazing',
  lvu: 'love you',
  ly: 'love you',
  yr: 'yaar',
  bro: 'bhai',
  h: 'hai',
  hn: 'hoon',
  hu: 'hoon',
  plz: 'please',
  pls: 'please',
  msg: 'message',
  wlcm: 'welcome',
  okie: 'ok',
  sry: 'sorry',
};

/**
 * Normalizes messy WhatsApp text (English + Hinglish + Devanagari):
 * - transliterates Devanagari/Arabic to phonetic Latin
 * - collapses elongated letters ("hiiiiiii" -> "hi", "byeeee" -> "bye")
 * - expands common WhatsApp/Hinglish shorthand ("hbd", "thnx", "hw r u", "sb thik h")
 */
export function canonicalizeConversationalText(raw: string): string {
  const transliterated = transliterateToPhoneticLatin(raw.normalize('NFKC'));
  const cleaned = transliterated
    .toLowerCase()
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, ' ')
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const expandedTokens = cleaned.split(' ').map((tok) => {
    const collapsedSingle = tok.replace(/(.)\1+/g, '$1');
    if (SHORTHAND_MAP[tok]) return SHORTHAND_MAP[tok];
    if (collapsedSingle === 'hi' || collapsedSingle === 'hey' || collapsedSingle === 'bye') {
      return collapsedSingle;
    }
    if (SHORTHAND_MAP[collapsedSingle]) return SHORTHAND_MAP[collapsedSingle];
    return tok;
  });

  return expandedTokens.join(' ').replace(/\s+/g, ' ').trim();
}

// ============================================================================
// Multilingual Lexicons & Ensemble Matching Engine
// ============================================================================

const TRANSACTIONAL_BUSINESS_RE =
  /\b(price|pricing|cost|rate|rates|fee|fees|quote|kimat|keemat|daam|precio|plan|plans|subscription|order|ord[-#\s]?\d+|tracking|track|delivery|deliver|dispatch|ship|shipping|refund|return|cancel|exchange|warranty|payment|pay|upi|qr|bank|invoice|receipt|cod|hours|open|opening|closing|address|location|timing|timings|available|stock|book|booking|appointment|slot|discount|coupon|offer)\b/i;

const BIRTHDAY_RE =
  /\b(happy\s*(?:b'?day|bday|birthday)|hbd|many\s+happy\s+returns|janam\s*din\s*mubarak|janamdin|happy\s+born\s*day|salgirah\s*mubarak|feliz\s+cumplea(?:n|ñ)os|joyeux\s+anniversaire|wish\s+you\s+a\s+very\s+happy\s+birthday)\b|जन्मदिन\s*मुबारक|हैप्पी\s*बर्थडे/i;

const CELEBRATION_RE =
  /\b(congrats|congratulations|badhai|mubarak|happy\s+(?:anniversary|new\s+year|diwali|holi|eid|christmas|rakhi|navratri|pongal|onam|easter|valentines?|mother'?s\s+day|father'?s\s+day|friendship\s+day|weekend)|merry\s+christmas|eid\s+mubarak|diwali\s+ki\s+shubhkamnaye|good\s+luck|all\s+the\s+best|best\s+wishes|cheers\s+to|felicidades|feliz\s+a(?:n|ñ)o)\b|बधाई|मुबारक|शुभकामनाएं|दीपावली/i;

const FAREWELL_RE =
  /\b(bye+|goodbye|good\s*bye|see\s+you|see\s+ya|cya|take\s+care|tc|good\s*night|gn|talk\s+soon|catch\s+you\s+later|alvida|phir\s+milte|chalta\s+hoon|chalte\s+hain|adios|chao|au\s+revoir)\b|अलविदा|शुभ\s*रात्रि/i;

const GRATITUDE_RE =
  /\b(thank\s*you|thanks+|thx|tysm|thanku|ty|shukriya|dhanyavaad|dhanyawad|bahut\s+shukriya|appreciate\s+it|gracias|merci|muchas\s+gracias|so\s+kind\s+of\s+you)\b|धन्यवाद|शुक्रिया/i;

const IDENTITY_RE =
  /\b(who\s+are\s+you|what(?:'s|\s+is)\s+your\s+name|are\s+you\s+(?:a\s+)?(?:bot|ai|human|real|person|robot)|tum\s+kaun\s+ho|aap\s+kaun\s+ho|tumhara\s+naam|aapka\s+naam|apna\s+naam|who\s+is\s+this)\b|आप\s*कौन\s*हैं|तुम\s*कौन\s*हो/i;

const WELLBEING_RE =
  /\b(how\s+are\s+you|how\s+r\s+u|how'?s\s+it\s+going|how\s+have\s+you\s+been|how\s+is\s+your\s+day|what'?s\s+up|wassup|sup|kaise\s+ho|kaisi\s+ho|kaise\s+hain|kya\s+haal|kya\s+chal\s+raha|sab\s+theek|como\s+estas|cómo\s+estás|ca\s+va|ça\s+va)\b|कैसे\s*हैं|कैसे\s*हो|क्या\s*हाल/i;

const COMPLIMENT_RE =
  /\b(you(?:'re|\s+are)\s+(?:so\s+|very\s+)?(?:sweet|kind|awesome|amazing|nice|great|helpful|cool|the\s+best|lovely|smart|friendly)|love\s+(?:this|you|it)|great\s+job|well\s+done|so\s+helpful|bahut\s+achha|bahut\s+badhiya|mast\s+hai|shandar|amazing|awesome|wonderful|lovely|badiya|superb)\b/i;

const PURE_GREETING_RE =
  /^(?:hi+|he+y+|he+llo+|hlo+|yo+|hola+|bonjour|salut|namaste|namaskar|pranam|ram\s*ram|radhe\s*radhe|salaam|assalam\w*\s*(?:alaikum)?|good\s*(?:morning|afternoon|evening|day)|gm|sup|greetings?|hi\s+there|hello\s+there|hey\s+there|hi\s+ji|hello\s+ji|namaste\s+ji|hi\s+bhai|hello\s+bhai|hey\s+bhai|hi\s+yaar|hey\s+yaar|hi\s+bro|hey\s+bro|hello\s+friend)(?:[\s!.,?🙏👋😊✨🎉]*)$/i;

const LEADING_GREETING_RE =
  /\b(hi+|he+y+|he+llo+|hlo+|namaste|namaskar|good\s*(?:morning|afternoon|evening)|hola|bonjour|salaam|assalam)\b/i;

const PHRASE_BANKS: Record<Exclude<ConversationalMoment, 'open_chat'>, string[]> = {
  birthday_wish: [
    'happy birthday',
    'happy bday',
    'many happy returns of the day',
    'janamdin mubarak',
    'janamdin ki shubhkamnaye',
    'salgirah mubarak',
    'wish you happy birthday',
    'happy born day',
    'feliz cumpleanos',
    'birthday wishes',
    'janamdin badhai',
  ],
  celebration_wish: [
    'congratulations',
    'congrats on this',
    'badhai ho',
    'bahut badhai',
    'happy anniversary',
    'happy diwali',
    'diwali ki shubhkamnaye',
    'eid mubarak',
    'happy holi',
    'happy new year',
    'merry christmas',
    'best wishes',
    'good luck',
    'all the best',
    'felicidades',
  ],
  wellbeing: [
    'how are you',
    'how are you doing',
    'how is your day',
    'whats up',
    'kaise ho',
    'kaisi ho',
    'kaise hain aap',
    'kya haal hai',
    'kya chal raha hai',
    'sab theek hai',
    'sab badhiya',
    'aur sunao',
    'como estas',
  ],
  gratitude: [
    'thank you',
    'thank you so much',
    'thanks a lot',
    'many thanks',
    'really appreciate it',
    'shukriya',
    'bahut shukriya',
    'dil se shukriya',
    'dhanyavaad',
    'bahut dhanyavaad',
    'gracias',
    'merci',
  ],
  farewell: [
    'bye',
    'goodbye',
    'see you later',
    'see you soon',
    'take care',
    'good night',
    'talk soon',
    'alvida',
    'phir milte hain',
    'achha chalta hoon',
    'adios',
  ],
  identity: [
    'who are you',
    'what is your name',
    'are you a bot',
    'are you a real person',
    'are you human',
    'tum kaun ho',
    'aap kaun ho',
    'tumhara naam kya hai',
    'apna naam batao',
  ],
  compliment: [
    'you are awesome',
    'you are so sweet',
    'you are very helpful',
    'great job',
    'well done',
    'love talking to you',
    'bahut achha laga',
    'bahut badhiya',
    'ekdum mast hai',
    'shandar hai',
  ],
  greeting: [
    'hi',
    'hello',
    'hey there',
    'namaste',
    'namaste ji',
    'namaskar',
    'good morning',
    'good afternoon',
    'good evening',
    'salaam alaikum',
    'hola',
    'hi bhai',
    'hello yaar',
  ],
};

// Ranked priority order so celebratory wishes beat bare greetings on mixed phrases
const MOMENT_PRIORITY: Array<Exclude<ConversationalMoment, 'open_chat'>> = [
  'birthday_wish',
  'celebration_wish',
  'identity',
  'farewell',
  'gratitude',
  'wellbeing',
  'compliment',
  'greeting',
];

const HINGLISH_TOKEN_SET = new Set([
  'kaise', 'kaisi', 'kya', 'haal', 'hal', 'bhai', 'bhaiya', 'yaar', 'yr', 'dost',
  'shukriya', 'shukrya', 'sukriya', 'dhanyavaad', 'dhanyawad', 'dhnyawad', 'dnyawad',
  'badhai', 'bdhai', 'mubarak', 'mbrk', 'janamdin', 'janmdin', 'salgirah',
  'theek', 'thik', 'achha', 'accha', 'acha', 'badhiya', 'badiya', 'bahut', 'bht', 'bhut',
  'aap', 'tum', 'tm', 'mera', 'meri', 'mere', 'hoon', 'hun', 'hu', 'hai', 'hain',
  'ji', 'aur', 'batao', 'bataiye', 'btao', 'milte', 'mlte', 'phir', 'phr', 'kal', 'aaj',
  'alvida', 'chal', 'raha', 'rha', 'sab', 'sb', 'kaun', 'kon', 'naam', 'nam',
  'namaste', 'nmste', 'namaskar', 'pranam', 'mast', 'shandar', 'sunao', 'laga', 'dil',
  'shubhkamnaye', 'diwali', 'holi', 'rakhi', 'apna', 'tumhara', 'aapka', 'chalta',
]);

const ENGLISH_TOKEN_SET = new Set([
  'hi', 'hello', 'hey', 'good', 'morning', 'afternoon', 'evening', 'night', 'day',
  'happy', 'birthday', 'congratulations', 'congrats', 'anniversary', 'wishes', 'luck',
  'thank', 'thanks', 'you', 'much', 'very', 'so', 'really', 'appreciate', 'please',
  'how', 'are', 'doing', 'what', 'whats', 'up', 'who', 'name', 'bot', 'human', 'real',
  'bye', 'goodbye', 'see', 'later', 'soon', 'take', 'care', 'talk', 'sweet', 'awesome',
  'amazing', 'nice', 'great', 'helpful', 'kind', 'friend', 'bro', 'love', 'this', 'your',
]);

const HINDI_SCRIPT_RE = /[\u0900-\u097F]/;
const SPANISH_MARKERS_RE =
  /\b(hola|gracias|feliz|cumpleaños|cumpleanos|como estas|cómo estás|adios|buenos dias|buenas tardes|buenas noches|felicidades)\b/i;

export function computeHinglishScore(rawText: string): number {
  const canonical = canonicalizeConversationalText(rawText);
  if (!canonical) return 0;
  const tokens = canonical.split(' ').filter(Boolean);
  if (tokens.length === 0) return 0;

  let hiHits = 0;
  let enHits = 0;
  for (const tok of tokens) {
    if (HINGLISH_TOKEN_SET.has(tok)) hiHits++;
    if (ENGLISH_TOKEN_SET.has(tok)) enHits++;
  }
  if (hiHits === 0) return 0;
  // Strong Hinglish signal even when code-switched ("hi bhai happy birthday yaar")
  const ratio = hiHits / Math.max(1, hiHits + enHits * 0.55);
  return Math.min(1, Number((ratio + (hiHits >= 2 ? 0.15 : 0)).toFixed(3)));
}

export function detectConversationalLanguage(
  text: string,
  hint?: string
): 'en' | 'hi-Latn' | 'hi' | 'es' {
  if (HINDI_SCRIPT_RE.test(text)) return 'hi';
  if (computeHinglishScore(text) >= 0.34) return 'hi-Latn';
  if (SPANISH_MARKERS_RE.test(text)) return 'es';
  if (hint === 'hi' || hint === 'hi-Latn' || hint === 'es') return hint;
  return 'en';
}

export function isTransactionalMessage(text: string): boolean {
  return TRANSACTIONAL_BUSINESS_RE.test(text);
}

/**
 * Ensemble similarity score between a canonical user phrase/window and a reference phrase.
 * Reuses intelligentMatcher.ts primitives:
 * - Phonetic skeleton token match (handles Hinglish/Devanagari spelling drift)
 * - Damerau-Levenshtein similarity (handles typos & letter swaps)
 * - Jaro-Winkler similarity (rewards matching prefixes)
 * - Character 2-gram & 3-gram Dice (handles spacing & partial edits)
 */
function scorePhraseEnsemble(
  inputCanon: string,
  inputTokens: string[],
  inputPhonetics: string[],
  phrase: string
): { score: number; method: ConversationalMatchMethod } {
  const phraseCanon = normalizeMatchingText(phrase);
  if (!phraseCanon || !inputCanon) return { score: 0, method: 'fallback' };

  if (inputCanon === phraseCanon) {
    return { score: 1, method: 'exact' };
  }

  // Exact whole-phrase containment (prefer longer phrases)
  const paddedInput = ` ${inputCanon} `;
  const paddedPhrase = ` ${phraseCanon} `;
  if (paddedInput.includes(paddedPhrase)) {
    const lengthRatio = Math.min(1, phraseCanon.length / Math.max(1, inputCanon.length));
    return {
      score: Number((0.91 + 0.08 * lengthRatio).toFixed(3)),
      method: 'exact',
    };
  }

  const phraseTokens = phraseCanon.split(' ').filter(Boolean);
  const phrasePhonetics = phraseTokens.map((t) => phoneticSkeleton(t));

  // Best sliding window of input tokens matching phrase length (prevents noise from extra words like "bhai" / "yaar")
  let bestWindowScore = 0;
  let bestMethod: ConversationalMatchMethod = 'fuzzy_ensemble';

  const windowSize = phraseTokens.length;
  const candidateWindows: string[][] = [];
  if (inputTokens.length <= windowSize) {
    candidateWindows.push(inputTokens);
  } else {
    for (let i = 0; i <= inputTokens.length - windowSize; i++) {
      candidateWindows.push(inputTokens.slice(i, i + windowSize));
    }
    // Also test full text if short
    if (inputTokens.length <= 6) {
      candidateWindows.push(inputTokens);
    }
  }

  for (const winTokens of candidateWindows) {
    const winText = winTokens.join(' ');
    const winPhonetics = winTokens.map((t) => phoneticSkeleton(t));

    // Phonetic token coverage (every phrase token matches some window token phonetically or fuzzily)
    let phoneticHits = 0;
    let fuzzyTokenSum = 0;
    for (let p = 0; p < phraseTokens.length; p++) {
      const pTok = phraseTokens[p];
      const pSkel = phrasePhonetics[p];
      let tokBest = 0;
      let phoneticHit = false;
      for (let w = 0; w < winTokens.length; w++) {
        const wTok = winTokens[w];
        const wSkel = winPhonetics[w];
        if (wSkel && pSkel && wSkel === pSkel && pTok.length >= 3) {
          phoneticHit = true;
          tokBest = 1;
          break;
        }
        const dl = damerauLevenshteinSimilarity(wTok, pTok);
        const jw = jaroWinklerSimilarity(wTok, pTok);
        const blendedTok = dl * 0.58 + jw * 0.42;
        if (blendedTok > tokBest) tokBest = blendedTok;
      }
      if (phoneticHit) phoneticHits++;
      fuzzyTokenSum += tokBest;
    }

    const tokenAvg = fuzzyTokenSum / phraseTokens.length;
    const phoneticRatio = phoneticHits / phraseTokens.length;

    const dlPhrase = damerauLevenshteinSimilarity(winText, phraseCanon);
    const jwPhrase = jaroWinklerSimilarity(winText, phraseCanon);
    const biDice = characterNgramDice(winText, phraseCanon, 2);
    const triDice = charNgramDice(winText, phraseCanon, 3);
    const ngramScore = biDice * 0.55 + triDice * 0.45;

    // Ensemble blend optimized for noisy short Hinglish + English WhatsApp messages
    const ensemble =
      tokenAvg * 0.42 +
      dlPhrase * 0.18 +
      jwPhrase * 0.15 +
      ngramScore * 0.17 +
      phoneticRatio * 0.08;

    const finalWinScore = phoneticRatio === 1 ? Math.max(ensemble, 0.9) : ensemble;

    if (finalWinScore > bestWindowScore) {
      bestWindowScore = finalWinScore;
      if (phoneticRatio >= 0.75 && phoneticHits > 0) {
        bestMethod = 'phonetic_hinglish';
      } else if (ngramScore > dlPhrase && ngramScore > jwPhrase) {
        bestMethod = 'ngram_dice';
      } else {
        bestMethod = 'fuzzy_ensemble';
      }
    }
  }

  // Also check unordered phonetic bag overlap for reordered Hinglish phrases ("mubarak janamdin")
  if (phrasePhonetics.length >= 2 && inputPhonetics.length >= 2) {
    const matchedBag = phrasePhonetics.filter(
      (ps) => ps.length >= 2 && inputPhonetics.some((is) => is === ps || jaroWinklerSimilarity(is, ps) >= 0.88)
    ).length;
    const bagScore = matchedBag / phrasePhonetics.length;
    if (bagScore === 1 && 0.92 > bestWindowScore) {
      return { score: 0.92, method: 'phonetic_hinglish' };
    }
  }

  return {
    score: Number(Math.min(1, bestWindowScore).toFixed(3)),
    method: bestMethod,
  };
}

/**
 * Full hybrid conversational matcher combining:
 * 1. Canonical SMS/Hinglish shorthand + Devanagari transliteration
 * 2. Priority regex rules (fast path)
 * 3. Ensemble phonetic + Damerau-Levenshtein + Jaro-Winkler + n-gram Dice scorer
 */
export function matchConversationalIntent(rawText: string): ConversationalMatchResult {
  const clean = rawText.trim();
  const hinglishScore = computeHinglishScore(clean);
  const language = detectConversationalLanguage(clean);

  if (!clean || isEmojiOnlyMessage(clean) || isPunctuationOrSymbolOnly(clean)) {
    return {
      moment: null,
      confidence: 0,
      matchedBy: 'fallback',
      matchedPhrase: null,
      language,
      hinglishScore,
    };
  }

  const canonical = canonicalizeConversationalText(clean);
  if (!canonical) {
    return {
      moment: null,
      confidence: 0,
      matchedBy: 'fallback',
      matchedPhrase: null,
      language,
      hinglishScore,
    };
  }

  // Fast path: celebrations & wishes (checked on both raw and canonicalized text!)
  if (BIRTHDAY_RE.test(clean) || BIRTHDAY_RE.test(canonical)) {
    return {
      moment: 'birthday_wish',
      confidence: 0.99,
      matchedBy: 'regex',
      matchedPhrase: 'birthday wish',
      language,
      hinglishScore,
    };
  }
  if (CELEBRATION_RE.test(clean) || CELEBRATION_RE.test(canonical)) {
    return {
      moment: 'celebration_wish',
      confidence: 0.98,
      matchedBy: 'regex',
      matchedPhrase: 'celebration wish',
      language,
      hinglishScore,
    };
  }

  // Pure greetings
  if (PURE_GREETING_RE.test(clean) || PURE_GREETING_RE.test(canonical)) {
    return {
      moment: 'greeting',
      confidence: 0.99,
      matchedBy: 'exact',
      matchedPhrase: canonical || clean.toLowerCase(),
      language,
      hinglishScore,
    };
  }

  // Never override explicit business/transactional intents (pricing, orders, UPI, hours)
  if (isTransactionalMessage(clean)) {
    return {
      moment: null,
      confidence: 0,
      matchedBy: 'fallback',
      matchedPhrase: null,
      language,
      hinglishScore,
    };
  }

  // Exact regex checks for clean social moments
  if (IDENTITY_RE.test(clean) || IDENTITY_RE.test(canonical)) {
    return { moment: 'identity', confidence: 0.97, matchedBy: 'regex', matchedPhrase: 'identity', language, hinglishScore };
  }
  if (FAREWELL_RE.test(clean) || FAREWELL_RE.test(canonical)) {
    return { moment: 'farewell', confidence: 0.97, matchedBy: 'regex', matchedPhrase: 'farewell', language, hinglishScore };
  }
  if (GRATITUDE_RE.test(clean) || GRATITUDE_RE.test(canonical)) {
    return { moment: 'gratitude', confidence: 0.97, matchedBy: 'regex', matchedPhrase: 'gratitude', language, hinglishScore };
  }
  if (WELLBEING_RE.test(clean) || WELLBEING_RE.test(canonical)) {
    return { moment: 'wellbeing', confidence: 0.96, matchedBy: 'regex', matchedPhrase: 'wellbeing', language, hinglishScore };
  }
  if (COMPLIMENT_RE.test(clean) || COMPLIMENT_RE.test(canonical)) {
    return { moment: 'compliment', confidence: 0.95, matchedBy: 'regex', matchedPhrase: 'compliment', language, hinglishScore };
  }

  // Ensemble phonetic + fuzzy + n-gram Dice scorer across multilingual phrase banks
  if (canonical) {
    const inputTokens = canonical.split(' ').filter(Boolean);
    const inputPhonetics = inputTokens.map((t) => phoneticSkeleton(t));

    let bestMoment: Exclude<ConversationalMoment, 'open_chat'> | null = null;
    let bestScore = 0;
    let bestMethod: ConversationalMatchMethod = 'fuzzy_ensemble';
    let bestPhrase: string | null = null;

    for (const moment of MOMENT_PRIORITY) {
      const phrases = PHRASE_BANKS[moment];
      for (const phrase of phrases) {
        // Avoid accidental fuzzy false-positives on very short greetings for long open sentences
        if (moment === 'greeting' && phrase.length <= 3 && inputTokens.length > 3) {
          continue;
        }
        const scored = scorePhraseEnsemble(canonical, inputTokens, inputPhonetics, phrase);
        // Tiny priority tie-breaker for higher-signal social moments
        const threshold = phrase.length <= 4 ? 0.84 : 0.74;
        if (scored.score >= threshold && scored.score > bestScore + 0.01) {
          bestScore = scored.score;
          bestMoment = moment;
          bestMethod = scored.method;
          bestPhrase = phrase;
        }
      }
    }

    if (bestMoment) {
      return {
        moment: bestMoment,
        confidence: bestScore,
        matchedBy: bestMethod,
        matchedPhrase: bestPhrase,
        language,
        hinglishScore,
      };
    }
  }

  if ((LEADING_GREETING_RE.test(clean) || LEADING_GREETING_RE.test(canonical)) && clean.split(/\s+/).length <= 5) {
    return {
      moment: 'greeting',
      confidence: 0.9,
      matchedBy: 'regex',
      matchedPhrase: 'greeting',
      language,
      hinglishScore,
    };
  }

  return {
    moment: 'open_chat',
    confidence: 0.4,
    matchedBy: 'fallback',
    matchedPhrase: null,
    language,
    hinglishScore,
  };
}

/**
 * Classifies a message into a human conversational moment, or null if it is
 * clearly a transactional business request (pricing, order tracking, payments, etc.).
 */
export function classifyConversationalMoment(text: string): ConversationalMoment | null {
  return matchConversationalIntent(text).moment;
}

export function isSocialMoment(moment: ConversationalMoment | null): boolean {
  return moment !== null && moment !== 'open_chat';
}

/**
 * Returns true if a saved keyword rule is a simple static greeting/wish/social trigger
 * that should be answered with a warm, varied conversational reply instead of repeating
 * the exact same canned line every single time.
 */
export function isConversationalOverrideForRule(
  rule: KeywordRule | null | undefined,
  text: string,
  moment: ConversationalMoment | null
): boolean {
  if (!rule || !moment || moment === 'open_chat') return false;
  if (isTransactionalMessage(text)) return false;

  const trigger = rule.trigger.trim();
  if (isTransactionalMessage(trigger)) return false;

  const triggerMatch = matchConversationalIntent(trigger);
  return triggerMatch.moment !== null && triggerMatch.moment !== 'open_chat' && triggerMatch.confidence >= 0.74;
}

// ============================================================================
// Anti-Repetition 2.0 (Fingerprint + Jaccard + Opening Phrase Similarity)
// ============================================================================

/** Strip punctuation, emojis, and extra spaces to compare reply similarity cleanly. */
export function normalizeReplyFingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, '')
    .replace(/[^a-z0-9\u0900-\u097F\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(text: string): Set<string> {
  const fp = normalizeReplyFingerprint(text);
  const tokens = fp.split(' ').filter((w) => w.length > 2);
  return new Set(tokens);
}

function openingSignature(text: string): string {
  return normalizeReplyFingerprint(text).split(' ').slice(0, 3).join(' ');
}

export function replyJaccardSimilarity(a: string, b: string): number {
  const setA = tokenSet(a);
  const setB = tokenSet(b);
  if (setA.size === 0 || setB.size === 0) {
    return normalizeReplyFingerprint(a) === normalizeReplyFingerprint(b) ? 1 : 0;
  }
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function isReplyTooSimilar(candidate: string, recentReplies: string[]): boolean {
  const candidateFp = normalizeReplyFingerprint(candidate);
  if (!candidateFp) return false;
  const candidateOpening = openingSignature(candidate);
  const lastReply = recentReplies[recentReplies.length - 1];

  for (const prev of recentReplies) {
    const prevFp = normalizeReplyFingerprint(prev);
    if (!prevFp) continue;
    if (candidateFp === prevFp) return true;
    if (replyJaccardSimilarity(candidate, prev) >= 0.7) return true;
    if (computeParaphraseSimilarity(candidate, prev) >= 0.72) return true;
  }

  // Prevent starting back-to-back replies with the exact same 3-word opener
  if (lastReply && candidateOpening.split(' ').length >= 3 && openingSignature(lastReply) === candidateOpening) {
    return true;
  }
  return false;
}

export function pickNonRepeatingVariation(
  candidates: string[],
  recentReplies: string[],
  seedOffset = 0
): string {
  if (candidates.length === 0) return '';
  const uniqueCandidates = candidates.filter((c) => c.trim().length > 0);
  if (uniqueCandidates.length === 0) return '';

  const fresh = uniqueCandidates.filter((c) => !isReplyTooSimilar(c, recentReplies));
  if (fresh.length > 0) {
    const idx = Math.abs(seedOffset) % fresh.length;
    return fresh[idx];
  }

  let best = uniqueCandidates[0];
  let oldestIndex = Infinity;
  for (const cand of uniqueCandidates) {
    const fp = normalizeReplyFingerprint(cand);
    const foundAt = [...recentReplies]
      .reverse()
      .findIndex((r) => normalizeReplyFingerprint(r) === fp);
    if (foundAt === -1) return cand;
    const recencyScore = -foundAt;
    if (recencyScore < oldestIndex) {
      oldestIndex = recencyScore;
      best = cand;
    }
  }
  return best;
}

// ============================================================================
// Rich Multilingual Reply Pools (English, Hinglish, Hindi, Spanish)
// ============================================================================

function stripEmojis(text: string): string {
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([!.,?])/g, '$1')
    .trim();
}

function applyPersonaStyle(
  baseText: string,
  persona: AssistantPersonaConfig,
  moment: ConversationalMoment,
  variationIndex: number
): string {
  const out = baseText.trim();

  if (persona.emojiStyle === 'none') {
    return stripEmojis(out);
  }

  if (persona.emojiStyle === 'expressive') {
    const extras: Record<ConversationalMoment, string[]> = {
      greeting: [' 😊✨', ' 👋💛', ' 🌟😊'],
      birthday_wish: [' 🎂🎉💛', ' 🥳✨🎁', ' 🎉💖✨'],
      celebration_wish: [' 🎉🥳✨', ' ✨🙌🎊', ' 🌟🎉'],
      gratitude: [' 😊💛', ' 🙌✨', ' 🙏😊'],
      wellbeing: [' 😊✨', ' ☀️😊', ' 😄💛'],
      farewell: [' 👋😊✨', ' 💛👋', ' 🌟👋'],
      identity: [' 😊✨', ' 👋😊', ' 💛'],
      compliment: [' 😊🥹✨', ' 💛🙏', ' 😄✨'],
      open_chat: [' 😊✨', ' 💛', ' 🙌'],
    };
    const suffixPool = extras[moment] || [' 😊'];
    const suffix = suffixPool[Math.abs(variationIndex) % suffixPool.length];
    return `${stripEmojis(out)}${suffix}`;
  }

  const hasEmoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(out);
  if (hasEmoji) return out;
  const lightPool: Partial<Record<ConversationalMoment, string>> = {
    greeting: ' 😊',
    birthday_wish: ' 🎂',
    celebration_wish: ' 🎉',
    gratitude: ' 😊',
    farewell: ' 👋',
    compliment: ' 😊',
  };
  return `${out}${lightPool[moment] || ''}`;
}

function getEnglishPools(name: string, tone: AssistantTone): Record<ConversationalMoment, string[]> {
  const toneSignoff =
    tone === 'professional_warm'
      ? 'How may I assist you today?'
      : tone === 'casual_human'
        ? "What's up?"
        : tone === 'playful_witty'
          ? "What's the fun topic today?"
          : "How's your day going so far?";

  const secondGreeting =
    tone === 'professional_warm'
      ? `Hello again! Thank you for reaching out to ${name}. Please let me know what you need and I will be glad to help.`
      : tone === 'casual_human'
        ? `Hey hey! Good to hear from you again — what can I do for you?`
        : tone === 'playful_witty'
          ? `Oh hi again! You just made my inbox smile twice — what's on your mind?`
          : `Hey again! Always happy to hear from you — how can I help right now?`;

  return {
    greeting: [
      `Hi! Thank you so much for your message — it's lovely to hear from you. ${toneSignoff}`,
      `Hey there! So glad you dropped a message. Tell me what's on your mind and I'll be right with you.`,
      `Hello! Thanks for reaching out — I'm ${name}, and I hope you're having a really good day. What can I help with?`,
      secondGreeting,
      `Good to hear from you! Thanks for stopping by — anything I can brighten or help you with today?`,
      `Nice hearing from you! Really appreciate you saying hello. What would you like to chat about?`,
      `Welcome back! Always nice when you pop in — how's everything treating you today?`,
    ],
    birthday_wish: [
      `Aww, thank you so much for the lovely birthday wishes! That really made my day — hope you're having an amazing day too!`,
      `Thank you kindly! It means a lot that you took a moment to wish me. Wishing you lots of happiness right back!`,
      `That's so sweet of you — thank you for the warm birthday wish! Hope something wonderful happens for you today too.`,
      `Oh, thank you! Hearing birthday wishes like yours truly brings a big smile. Cheers to great days ahead for both of us!`,
      `Really appreciate the birthday love! Thank you so much for remembering and sending such kind words.`,
      `You just made this day even brighter — thank you for the thoughtful wishes! Have a fantastic one yourself.`,
      `So grateful for your birthday wish! Sending good vibes and big smiles right back your way.`,
    ],
    celebration_wish: [
      `Thank you so much for those warm wishes! Truly appreciate you celebrating the moment with me — wishing you the very best too!`,
      `That means a lot, thank you! Sending lots of good energy and happy vibes right back your way.`,
      `Aww, thank you for your kindness! Always feels special hearing good wishes like that.`,
      `So thoughtful of you to send wishes! Wishing you joy, success, and plenty of reasons to celebrate as well.`,
      `Huge thank you! Your message really brought a smile — hope life is treating you wonderfully today.`,
      `Heartfelt thanks! May your days be just as bright and full of good news too.`,
    ],
    gratitude: [
      `You're very welcome! I'm always happy to help — just drop a message anytime.`,
      `Anytime at all! Really glad I could be helpful today.`,
      `No need to thank me — it's always a pleasure chatting with you! Let me know if anything else comes up.`,
      `My pleasure! Feel free to reach out whenever you want a hand or just want to say hi.`,
      `So glad to hear that! Wishing you an easy and pleasant rest of your day.`,
      `Happy I could help! You know where to find me anytime.`,
    ],
    wellbeing: [
      `I'm doing really well, thanks for asking! How are things going on your side today?`,
      `Feeling great and happy to chat with you! How's your day shaping up?`,
      `All good over here — thanks for checking in! Tell me how you're doing today.`,
      `Doing wonderfully, especially now that you popped in to say hi! Anything exciting happening for you today?`,
      `Pretty great, thank you! Hope you're having a relaxed and happy day yourself.`,
      `Can't complain — energized and glad we're talking! How about you?`,
    ],
    farewell: [
      `Take good care of yourself! It was really nice chatting — message anytime you like.`,
      `Bye for now! Wishing you a wonderful rest of your day, and see you next time.`,
      `Catch you later! Always lovely talking with you — have a great one ahead.`,
      `Goodbye! Stay well, and feel free to drop by whenever you feel like a chat.`,
      `See you soon! Thanks for stopping by today — take care!`,
    ],
    identity: [
      `I'm ${name}, your friendly personal assistant! I'm here to chat naturally, respond warmly to your messages, and help out whenever you need.`,
      `You can call me ${name}! Think of me as a helpful, conversational buddy who's always around to talk and keep things easy.`,
      `Hi, I'm ${name}! I'm an assistant built to have genuine, thoughtful conversations instead of sending stiff, repeated auto-replies.`,
      `I'm ${name} — here to answer your messages like a real, friendly conversation partner. Ask me anything or just say hello!`,
    ],
    compliment: [
      `Oh, that's so kind of you to say — thank you! You definitely know how to make someone's day brighter.`,
      `Really appreciate the sweet words! I'm glad our chat feels warm and helpful.`,
      `Thank you! Hearing that makes my day — always happy to be here for you.`,
      `Aww, thanks a bunch! That put a big smile right on my screen.`,
    ],
    open_chat: [
      `Thanks for sharing that! I'm right here with you — tell me a little more about what's on your mind.`,
      `I hear you! That's interesting — how are you feeling about it, or would you like to talk it through?`,
      `Always glad you feel comfortable messaging me about that. What would be most helpful right now?`,
      `Got it, thanks for telling me! Feel free to share more details whenever you're ready.`,
      `I appreciate you reaching out about that — let's keep chatting! What else is going on today?`,
    ],
  };
}

function getHinglishPools(name: string): Record<ConversationalMoment, string[]> {
  return {
    greeting: [
      `Hi! Message karne ke liye bahut shukriya — kaise ho aaj? Bataiye, kya baat hai?`,
      `Hello ji! Aapka message dekh kar bahut achha laga. Sab badhiya chal raha hai?`,
      `Hey! Welcome — main ${name} hoon. Aaj din kaisa ja raha hai aapka?`,
      `Namaste! Phir se baat karke khushi hui. Bataiye, kaise help kar sakta hoon?`,
      `Arre hi! Shukriya hello bolne ke liye — kuch poochna ho ya bas baat karni ho, main yahin hoon!`,
      `Good to hear from you ji! Batao aaj kya naya chal raha hai?`,
      `Salaam ji! Bahut achha laga aapne message kiya — sab khairiyat?`,
    ],
    birthday_wish: [
      `Aww, birthday wishes ke liye dil se bahut shukriya! Aapka message dekh kar din ban gaya — aapka din bhi shandar guzre!`,
      `Bahut-bahut shukriya yaar! Yaad rakhne aur itni pyaari wish bhejne ke liye dil se thank you.`,
      `Thank you so much ji! Aisi acchi wishes sun kar sach mein bahut khushi hui. Aap bhi hamesha khush raho!`,
      `Dil se shukriya itni warm birthday wish ke liye! Aapko bhi dher saari khushiyan milti rahein.`,
      `Itna sweet message bhejne ke liye thank you! Aapka bhi aane wala waqt bahut zabardast ho.`,
      `Sach mein face pe smile aa gayi aapki wish padh kar! Bahut pyaar aur thank you aapko.`,
      `Kya baat hai yaar, yaad rakha aapne! Birthday wish ke liye dher saara shukriya.`,
    ],
    celebration_wish: [
      `Bahut shukriya in pyaari shubhkamnaon ke liye! Aapko bhi dil se dher saari badhai aur khushiyan!`,
      `Thank you so much! Aapki wishes padh kar sach mein bahut achha laga. Aapka din bhi shandar rahe!`,
      `Dil se shukriya! Hamesha aise hi positive aur khush raho aap.`,
      `Aww, yaad rakh kar wish karne ke liye bahut thank you! Sab kuch badhiya hota rahe aapke saath.`,
      `Itni khubsurat wish bhejne ke liye aabhar ji! Aapko bhi dher saari kamyabi mile.`,
    ],
    gratitude: [
      `Arre bilkul welcome! Kabhi bhi koi baat ho ya help chahiye ho, bejhijhak message kar dena.`,
      `Koi baat nahi ji, mujhe khushi hui baat karke! Aapka din bahut achha rahe.`,
      `Arey thank you kis baat ka — hamesha haazir hoon! Aur kuch chahiye ho toh zaroor batana.`,
      `Dil se welcome! Jab bhi baat karni ho, bas ek hi bol dena.`,
      `My pleasure ji! Aise hi connected rehna.`,
    ],
    wellbeing: [
      `Main bilkul theek hoon, poochne ke liye shukriya! Aap sunao, aap kaise ho aur din kaisa chal raha hai?`,
      `Sab ekdum badhiya chal raha hai! Aapki taraf sab theek hai na?`,
      `Bilkul mast hoon, aap se baat karke aur bhi achha laga! Batao kya haal-chaal hain?`,
      `Main badhiya hoon ji! Aaj aapka plan kya hai?`,
      `Ekdum first class! Aap bataiye, sab kaisa chal raha hai ghar-parivaar mein?`,
    ],
    farewell: [
      `Apna dhyaan rakhna! Baat karke bahut achha laga, phir milte hain jaldi.`,
      `Bye ji! Aapka baaki din bahut sukoon aur khushiyon bhara rahe.`,
      `Chalo phir baat karte hain! Take care, jab man kare message kar dena.`,
      `Alvida abhi ke liye — hamesha muskurate rehna!`,
      `Good bye yaar! Jaldi phir baat karenge, apna khayal rakhna.`,
    ],
    identity: [
      `Main ${name} hoon, aapka friendly personal assistant! Main natural tareeke se baat karta hoon taaki aapko har baar same robotic reply na mile.`,
      `Mera naam ${name} hai! Samjho ek dost jaisa assistant hoon jo har message ka alag aur dil se jawab deta hai.`,
      `Main ${name} hoon — greeting ho, wishes hon, ya normal baat-cheet, main hamesha warm reply dene ke liye ready hoon.`,
    ],
    compliment: [
      `Arey itni taarif ke liye dil se shukriya! Aapne mera din bana diya.`,
      `Bahut thank you! Khushi hui ki aapko baat karke achha laga.`,
      `Aww, itne sweet words ke liye shukriya! Hamesha aise hi baat karte rahenge.`,
    ],
    open_chat: [
      `Achha, samajh gaya! Is baare mein thoda aur batao na, sunne mein interesting lag raha hai.`,
      `Shukriya share karne ke liye! Main yahin hoon, aage bataiye kya soch rahe ho aap?`,
      `Haan, baat toh sahi hai! Aur batao, iske alawa aaj kya chal raha hai?`,
      `Bilkul sun raha hoon — jo bhi man mein ho, khul kar bata sakte ho.`,
    ],
  };
}

function getHindiPools(name: string): Record<ConversationalMoment, string[]> {
  return {
    greeting: [
      `नमस्ते! संदेश भेजने के लिए आपका बहुत धन्यवाद। आज आपका दिन कैसा चल रहा है?`,
      `नमस्ते जी! आपसे बात करके बहुत अच्छा लगा। बताइए, मैं आपकी क्या मदद कर सकता हूँ?`,
      `प्रणाम! मैं ${name} हूँ। आशा है आप स्वस्थ और प्रसन्न होंगे — आज क्या हाल हैं?`,
      `हैलो! फिर से आपका संदेश पाकर खुशी हुई। बताइए, क्या बात करना चाहते हैं?`,
    ],
    birthday_wish: [
      `जन्मदिन की शुभकामनाओं के लिए हृदय से बहुत-बहुत धन्यवाद! आपका संदेश पढ़कर दिन बहुत खास हो गया।`,
      `इतनी प्यारी बधाई के लिए दिल से धन्यवाद! आपको भी जीवन में ढेर सारी खुशियाँ मिलें।`,
      `बहुत धन्यवाद जी! याद रखकर इतनी सुंदर शुभकामनाएँ भेजने के लिए आभारी हूँ।`,
      `आपकी शुभकामनाओं ने वाकई चेहरे पर मुस्कान ला दी — बहुत-बहुत धन्यवाद!`,
    ],
    celebration_wish: [
      `इतनी सुंदर शुभकामनाओं के लिए बहुत धन्यवाद! आपको भी ढेर सारी खुशियाँ और सफलता मिलें।`,
      `दिल से धन्यवाद! आपके स्नेह और शुभ संदेश के लिए आभारी हूँ।`,
      `बहुत-बहुत धन्यवाद! आशा है आपका दिन भी आनंदमय और शुभ हो।`,
    ],
    gratitude: [
      `आपका बहुत स्वागत है! जब भी कोई सहायता या बातचीत करनी हो, बेझिझक संदेश भेजें।`,
      `कोई बात नहीं जी, आपसे बात करके हमेशा खुशी होती है।`,
      `धन्यवाद की कोई आवश्यकता नहीं — मैं सदैव आपकी सहायता के लिए तैयार हूँ।`,
    ],
    wellbeing: [
      `मैं बिल्कुल ठीक हूँ, पूछने के लिए धन्यवाद! आप कैसे हैं और आज का दिन कैसा बीत रहा है?`,
      `सब कुशल-मंगल है! आशा है आप भी पूरी तरह स्वस्थ और खुश होंगे।`,
      `मैं बहुत अच्छा हूँ! बताइए, आपकी ओर से क्या समाचार हैं?`,
    ],
    farewell: [
      `अपना ध्यान रखिएगा! आपसे बात करके अच्छा लगा, फिर मिलेंगे।`,
      `नमस्ते जी! आपका शेष दिन बहुत सुखद हो।`,
      `अलविदा! जब भी मन करे, फिर से संदेश जरूर कीजिएगा।`,
    ],
    identity: [
      `मैं ${name} हूँ, आपका मैत्रीपूर्ण सहायक। मैं हर संदेश का स्वाभाविक और अलग तरीके से उत्तर देता हूँ।`,
      `मेरा नाम ${name} है! मैं आपसे बिल्कुल सहज और आत्मीय बातचीत करने के लिए यहाँ हूँ।`,
    ],
    compliment: [
      `इतने अच्छे शब्दों के लिए बहुत धन्यवाद! आपने वाकई मेरा दिन बना दिया।`,
      `हृदय से आभार! खुशी हुई कि आपको हमारी बातचीत पसंद आई।`,
    ],
    open_chat: [
      `आपने जो साझा किया उसके लिए धन्यवाद! कृपया इस बारे में थोड़ा और बताइए।`,
      `जी, मैं आपकी बात ध्यान से सुन रहा हूँ। आगे क्या कहना चाहते हैं?`,
      `बहुत अच्छा लगा जानकर! इसके अलावा आज क्या चल रहा है?`,
    ],
  };
}

function getSpanishPools(name: string): Record<ConversationalMoment, string[]> {
  return {
    greeting: [
      `¡Hola! Muchas gracias por escribir — qué alegría saludarte. ¿Cómo va tu día?`,
      `¡Hola! Qué gusto saber de ti. Soy ${name}, dime en qué te puedo acompañar hoy.`,
      `¡Buenas! Gracias por tu mensaje — espero que estés teniendo un día genial.`,
      `¡Hola de nuevo! Siempre es un placer leerte. ¿Qué tienes en mente hoy?`,
    ],
    birthday_wish: [
      `¡Muchas gracias por tus lindos deseos de cumpleaños! De verdad me alegraste el día.`,
      `¡Qué detalle tan bonito, gracias! Te deseo muchísima felicidad a ti también.`,
      `¡Mil gracias por acordarte y escribir con tanto cariño! Un abrazo grande.`,
    ],
    celebration_wish: [
      `¡Muchísimas gracias por tus buenos deseos! Te mando la mejor energía de vuelta.`,
      `¡Qué amable de tu parte! Gracias por compartir este momento con tanto cariño.`,
    ],
    gratitude: [
      `¡Con mucho gusto! Aquí estoy siempre que necesites conversar o pedir ayuda.`,
      `¡No hay de qué! Fue un verdadero placer ayudarte hoy.`,
    ],
    wellbeing: [
      `¡Todo muy bien por aquí, gracias por preguntar! ¿Cómo estás tú hoy?`,
      `¡De maravilla! Espero que tu día vaya igual de bien.`,
    ],
    farewell: [
      `¡Cuídate mucho! Fue un gusto charlar contigo, escríbeme cuando quieras.`,
      `¡Hasta pronto! Que tengas un resto del día excelente.`,
    ],
    identity: [
      `Soy ${name}, tu asistente personal. Me gusta conversar de forma natural y cercana sin repetir siempre lo mismo.`,
    ],
    compliment: [
      `¡Qué palabras tan lindas, gracias! Me alegra muchísimo leerte.`,
    ],
    open_chat: [
      `¡Gracias por contármelo! Cuéntame un poco más si te apetece.`,
      `Te leo con atención — ¿cómo te sientes con eso?`,
    ],
  };
}

export function buildHumanConversationalReply(params: {
  text: string;
  moment?: ConversationalMoment | null;
  language?: string;
  persona?: Partial<AssistantPersonaConfig>;
  recentReplies?: string[];
  senderName?: string;
  variationSeed?: number;
}): {
  reply: string;
  moment: ConversationalMoment;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
  match: ConversationalMatchResult;
} {
  const persona = sanitizePersonaConfig(params.persona);
  const match = matchConversationalIntent(params.text);
  const language = detectConversationalLanguage(params.text, params.language || match.language);
  const moment = params.moment || match.moment || 'open_chat';
  const recent = params.recentReplies || [];

  const pools =
    language === 'hi'
      ? getHindiPools(persona.assistantName)
      : language === 'hi-Latn'
        ? getHinglishPools(persona.assistantName)
        : language === 'es'
          ? getSpanishPools(persona.assistantName)
          : getEnglishPools(persona.assistantName, persona.tone);

  const candidates = pools[moment] || pools.open_chat;
  const seed = params.variationSeed ?? recent.length + params.text.length;
  const selected = pickNonRepeatingVariation(candidates, recent, seed);
  const styled = applyPersonaStyle(selected, persona, moment, seed);

  const greetingName = params.senderName?.trim().split(/\s+/)[0];
  const finalReply =
    greetingName && greetingName.length >= 2 && moment === 'greeting' && !styled.includes(greetingName)
      ? styled.replace(/^(Hi|Hey|Hello|Namaste)([!,\s])/, `$1 ${greetingName}$2`)
      : styled;

  return {
    reply: finalReply,
    moment,
    language,
    match: { ...match, moment, language },
  };
}

/**
 * Returns true only when follow-up quick-reply buttons make sense for the
 * conversation (greetings and introductions). Heartfelt wishes, thanks,
 * compliments, wellbeing checks, farewells, and open-ended general chats
 * should stay clean, warm, human text with no unrelated buttons cluttering
 * the reply.
 */
export function shouldShowConversationalQuickReplies(
  moment: ConversationalMoment | null | undefined
): boolean {
  return moment === 'greeting' || moment === 'identity';
}

/**
 * Generates up to 3 natural, context-aware quick-reply buttons tailored to the
 * detected moment and language (English or Hinglish), avoiding repeating the
 * message the user just tapped/sent. Returns an empty list for heartfelt,
 * closing, or casual moments where buttons feel intrusive.
 */
export function buildConversationalQuickReplies(params: {
  moment: ConversationalMoment;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
  lastUserText?: string;
}): ConversationalQuickReply[] {
  if (!shouldShowConversationalQuickReplies(params.moment)) {
    return [];
  }
  const lastCanon = canonicalizeConversationalText(params.lastUserText || '');

  const hinglishMap: Record<ConversationalMoment, ConversationalQuickReply[]> = {
    greeting: [
      { id: 'qr-hi-well', label: 'Kaise ho?', text: 'Kaise ho?' },
      { id: 'qr-hi-bday', label: 'Happy birthday!', text: 'Janamdin mubarak!' },
      { id: 'qr-hi-who', label: 'Tum kaun ho?', text: 'Tum kaun ho?' },
      { id: 'qr-hi-thx', label: 'Shukriya!', text: 'Bahut shukriya!' },
    ],
    birthday_wish: [
      { id: 'qr-hi-well', label: 'Kaise ho?', text: 'Aaj kaise ho?' },
      { id: 'qr-hi-congrats', label: 'Badhai ho!', text: 'Bahut badhai ho!' },
      { id: 'qr-hi-comp', label: 'Bahut sweet ho', text: 'Aap bahut sweet ho!' },
      { id: 'qr-hi-bye', label: 'Bye, take care', text: 'Bye, apna dhyaan rakhna' },
    ],
    celebration_wish: [
      { id: 'qr-hi-thx', label: 'Shukriya!', text: 'Bahut shukriya yaar!' },
      { id: 'qr-hi-well', label: 'Sb theek hai?', text: 'Sab theek hai na?' },
      { id: 'qr-hi-comp', label: 'Bahut badhiya', text: 'Bahut badhiya laga!' },
    ],
    gratitude: [
      { id: 'qr-hi-well', label: 'Kaise ho?', text: 'Kaise ho?' },
      { id: 'qr-hi-hi', label: 'Hi phir se', text: 'Hi bhai!' },
      { id: 'qr-hi-bye', label: 'Bye ji', text: 'Bye, phir milte hain' },
    ],
    wellbeing: [
      { id: 'qr-hi-comp', label: 'Ekdum badhiya!', text: 'Bahut badhiya laga!' },
      { id: 'qr-hi-bday', label: 'Happy birthday!', text: 'Happy birthday yaar!' },
      { id: 'qr-hi-thx', label: 'Shukriya!', text: 'Shukriya poochne ke liye' },
    ],
    farewell: [
      { id: 'qr-hi-hi', label: 'Hi phir se', text: 'Namaste phir se!' },
      { id: 'qr-hi-thx', label: 'Shukriya!', text: 'Bahut shukriya!' },
      { id: 'qr-hi-comp', label: 'Nice chatting', text: 'Baat karke achha laga' },
    ],
    identity: [
      { id: 'qr-hi-well', label: 'Kaise ho?', text: 'Kaise ho aaj?' },
      { id: 'qr-hi-bday', label: 'Happy birthday!', text: 'Janamdin mubarak!' },
      { id: 'qr-hi-thx', label: 'Shukriya!', text: 'Thank you yaar!' },
    ],
    compliment: [
      { id: 'qr-hi-thx', label: 'Shukriya!', text: 'Bahut shukriya!' },
      { id: 'qr-hi-well', label: 'Kya chal raha?', text: 'Aur kya chal raha hai?' },
      { id: 'qr-hi-bye', label: 'Bye, take care', text: 'Bye, take care!' },
    ],
    open_chat: [
      { id: 'qr-hi-well', label: 'Kaise ho?', text: 'Kaise ho?' },
      { id: 'qr-hi-thx', label: 'Shukriya!', text: 'Bahut shukriya!' },
      { id: 'qr-hi-bday', label: 'Happy birthday!', text: 'Happy birthday bhai!' },
    ],
  };

  const englishMap: Record<ConversationalMoment, ConversationalQuickReply[]> = {
    greeting: [
      { id: 'qr-en-well', label: 'How are you?', text: 'How are you doing?' },
      { id: 'qr-en-bday', label: 'Happy birthday!', text: 'Happy birthday!' },
      { id: 'qr-en-who', label: 'Who are you?', text: 'Who are you?' },
      { id: 'qr-en-hi-lang', label: 'Namaste!', text: 'Namaste, kaise ho?' },
    ],
    birthday_wish: [
      { id: 'qr-en-well', label: 'How are you?', text: 'How are you feeling today?' },
      { id: 'qr-en-comp', label: "You're so sweet!", text: "You're so sweet!" },
      { id: 'qr-en-congrats', label: 'Best wishes!', text: 'Congratulations and best wishes!' },
      { id: 'qr-en-bye', label: 'Take care!', text: 'Bye, take care!' },
    ],
    celebration_wish: [
      { id: 'qr-en-thx', label: 'Thank you!', text: 'Thank you so much!' },
      { id: 'qr-en-well', label: 'How are you?', text: 'How are you today?' },
      { id: 'qr-en-comp', label: 'So thoughtful', text: 'That is really nice of you!' },
    ],
    gratitude: [
      { id: 'qr-en-well', label: 'How are you?', text: 'How are you doing today?' },
      { id: 'qr-en-bday', label: 'Happy birthday!', text: 'Happy birthday!' },
      { id: 'qr-en-bye', label: 'Bye for now', text: 'Bye, take care!' },
    ],
    wellbeing: [
      { id: 'qr-en-comp', label: "You're awesome", text: "You're awesome, thanks!" },
      { id: 'qr-en-thx', label: 'Thanks a lot', text: 'Thank you for asking!' },
      { id: 'qr-en-bday', label: 'Happy birthday!', text: 'Happy birthday!' },
    ],
    farewell: [
      { id: 'qr-en-hi', label: 'Say hi again', text: 'Hi again!' },
      { id: 'qr-en-thx', label: 'Thank you!', text: 'Thank you so much!' },
      { id: 'qr-en-well', label: 'How are you?', text: 'How are you?' },
    ],
    identity: [
      { id: 'qr-en-well', label: 'How are you?', text: 'How are you today?' },
      { id: 'qr-en-bday', label: 'Happy birthday!', text: 'Happy birthday!' },
      { id: 'qr-en-hi-lang', label: 'Try Hinglish', text: 'Namaste, kaise ho?' },
    ],
    compliment: [
      { id: 'qr-en-thx', label: 'Thanks!', text: 'Thank you so much!' },
      { id: 'qr-en-well', label: "What's new?", text: "How's your day going?" },
      { id: 'qr-en-bye', label: 'Bye, take care', text: 'Bye, take care!' },
    ],
    open_chat: [
      { id: 'qr-en-well', label: 'How are you?', text: 'How are you?' },
      { id: 'qr-en-thx', label: 'Thank you!', text: 'Thank you!' },
      { id: 'qr-en-hi-lang', label: 'Try Hinglish', text: 'Namaste, sab theek?' },
    ],
  };

  const pool =
    params.language === 'hi-Latn' || params.language === 'hi'
      ? hinglishMap[params.moment] || hinglishMap.open_chat
      : englishMap[params.moment] || englishMap.open_chat;

  const filtered = pool.filter((item) => {
    const itemCanon = canonicalizeConversationalText(item.text);
    return !lastCanon || itemCanon !== lastCanon;
  });

  return (filtered.length >= 3 ? filtered : pool).slice(0, 3);
}

/**
 * Returns all unique built-in conversational quick-reply options across
 * moments and languages so signed WhatsApp button taps can be verified safely.
 */
export function getConversationalQuickReplyCatalog(): ConversationalQuickReply[] {
  const moments: ConversationalMoment[] = [
    'greeting',
    'birthday_wish',
    'celebration_wish',
    'gratitude',
    'wellbeing',
    'farewell',
    'identity',
    'compliment',
    'open_chat',
  ];
  const languages: Array<'en' | 'hi-Latn'> = ['en', 'hi-Latn'];
  const seen = new Set<string>();
  const catalog: ConversationalQuickReply[] = [];
  for (const language of languages) {
    for (const moment of moments) {
      for (const item of buildConversationalQuickReplies({ moment, language })) {
        const key = item.text.trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        catalog.push(item);
      }
    }
  }
  return catalog;
}

export function buildConversationalSystemInstruction(params: {
  persona?: Partial<AssistantPersonaConfig>;
  languageDirective: string;
  moment?: ConversationalMoment | null;
  recentReplies?: string[];
  businessContext?: string;
  welcomeMessage?: string;
  isGeneralMode?: boolean;
  knowledgeContext?: string;
}): string {
  const persona = sanitizePersonaConfig(params.persona);
  const toneGuide: Record<AssistantTone, string> = {
    warm_friendly: 'warm, kind, genuinely attentive, like a thoughtful friend who cares',
    casual_human: 'relaxed, natural, everyday texting voice — concise and human, never stiff',
    professional_warm: 'courteous, reassuring, and personal without sounding corporate or scripted',
    playful_witty: 'lighthearted, upbeat, and cheerful while staying respectful and natural',
  };
  const emojiGuide: Record<AssistantEmojiStyle, string> = {
    none: 'Do NOT use any emojis.',
    light: 'Use at most 1 natural emoji when it genuinely fits the mood.',
    expressive: 'Feel free to use 1-3 warm, natural emojis that match the conversation.',
  };

  const recentList = (params.recentReplies || [])
    .slice(-6)
    .map((r, i) => `  ${i + 1}. "${r.replace(/\s+/g, ' ').slice(0, 140)}"`)
    .join('\n');

  const momentHint =
    params.moment === 'birthday_wish'
      ? 'The user just sent birthday wishes — reply with heartfelt, fresh gratitude and warm wishes back, like a real person.'
      : params.moment === 'celebration_wish'
        ? 'The user sent congratulations or festive wishes — respond warmly, personally, and return good wishes.'
        : params.moment === 'greeting'
          ? 'The user greeted you — thank them warmly for messaging, acknowledge them personally, and ask a gentle follow-up.'
          : params.moment === 'gratitude'
            ? 'The user thanked you — respond graciously and naturally, inviting them to chat anytime.'
            : params.moment === 'wellbeing'
              ? 'The user asked how you are — share a cheerful, human response and ask about them back.'
              : params.moment === 'farewell'
                ? 'The user is saying goodbye — give a warm, personal send-off.'
                : params.moment === 'identity'
                  ? `Introduce yourself warmly as ${persona.assistantName}, a friendly conversational assistant.`
                  : 'Respond naturally and thoughtfully to whatever the user just said, building on the conversation context.';

  return [
    `You are ${persona.assistantName}, a real-feeling conversational friend and general assistant chatting one-on-one in English or Hinglish.`,
    `Tone & Personality: ${toneGuide[persona.tone]}.`,
    emojiGuide[persona.emojiStyle],
    persona.customInstructions ? `Extra Personal Style Notes: ${persona.customInstructions}` : '',
    params.isGeneralMode
      ? 'GENERAL CONVERSATION MODE (IMPORTANT): Chat like a normal, knowledgeable human friend. Share accurate general knowledge about India, Indian states, world geography, culture, science, OTT shows/movies, and everyday topics. Do NOT mention pricing, plans, orders, store hours, refunds, bookings, or business promotions.'
      : params.businessContext
        ? `Optional Business Context (use only if directly relevant): ${params.businessContext}`
        : '',
    !params.isGeneralMode && params.welcomeMessage ? `Store Welcome Note: ${params.welcomeMessage}` : '',
    params.knowledgeContext ? `LONG-TERM CONTEXT, EMOTIONS & MEMORY:\n${params.knowledgeContext}` : '',
    `Current Moment: ${momentHint}`,
    recentList
      ? `ANTI-REPETITION RULE (CRITICAL): You already sent these replies earlier in this chat. Do NOT repeat them, do NOT reuse the same opening 3 words, and write something genuinely fresh and natural:\n${recentList}`
      : 'Write a fresh, genuine, human-sounding reply — never sound like a canned template or IVR script.',
    `Language Rule: ${params.languageDirective}`,
    'Keep it concise, engaging, and natural (2-4 sentences like a thoughtful WhatsApp friend). Never output JSON, markdown headers, bracketed labels, or system jargon.',
  ]
    .filter(Boolean)
    .join('\n');
}
