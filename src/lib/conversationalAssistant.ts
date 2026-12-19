import type { KeywordRule } from './quotaRules';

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
  assistantName: 'Maya',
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

const TRANSACTIONAL_BUSINESS_RE =
  /\b(price|pricing|cost|rate|rates|fee|fees|quote|kimat|keemat|daam|precio|plan|plans|subscription|order|ord[-#\s]?\d+|tracking|track|delivery|deliver|dispatch|ship|shipping|refund|return|cancel|exchange|warranty|payment|pay|upi|qr|bank|invoice|receipt|cod|hours|open|opening|closing|address|location|timing|timings|available|stock|book|booking|appointment|slot|discount|coupon|offer)\b/i;

const BIRTHDAY_RE =
  /\b(happy\s*(?:b'?day|bday|birthday)|hbd|many\s+happy\s+returns|janam\s*din\s*mubarak|janamdin|happy\s+born\s*day|salgirah\s*mubarak|feliz\s+cumplea(?:n|ñ)os|joyeux\s+anniversaire|wish\s+you\s+a\s+very\s+happy\s+birthday)\b|जन्मदिन\s*मुबारक|हैप्पी\s*बर्थडे/i;

const CELEBRATION_RE =
  /\b(congrats|congratulations|badhai|mubarak|happy\s+(?:anniversary|new\s+year|diwali|holi|eid|christmas|rakhi|navratri|pongal|onam|easter|valentines?|mother'?s\s+day|father'?s\s+day|friendship\s+day|weekend)|merry\s+christmas|eid\s+mubarak|diwali\s+ki\s+shubhkamnaye|good\s+luck|all\s+the\s+best|best\s+wishes|cheers\s+to|felicidades|feliz\s+a(?:n|ñ)o)\b|बधाई|मुबारक|शुभकामनाएं|दीपावली/i;

const FAREWELL_RE =
  /\b(bye+|goodbye|good\s*bye|see\s+you|see\s+ya|cya|take\s+care|tc|good\s*night|gn|talk\s+soon|catch\s+you\s+later|alvida|phir\s+milte|adios|chao|au\s+revoir)\b|अलविदा|शुभ\s*रात्रि/i;

const GRATITUDE_RE =
  /\b(thank\s*you|thanks+|thx|tysm|thanku|ty|shukriya|dhanyavaad|dhanyawad|bahut\s+shukriya|appreciate\s+it|gracias|merci|muchas\s+gracias|so\s+kind\s+of\s+you)\b|धन्यवाद|शुक्रिया/i;

const IDENTITY_RE =
  /\b(who\s+are\s+you|what(?:'s|\s+is)\s+your\s+name|are\s+you\s+(?:a\s+)?(?:bot|ai|human|real|person|robot)|tum\s+kaun\s+ho|aap\s+kaun\s+ho|tumhara\s+naam|aapka\s+naam|who\s+is\s+this)\b|आप\s*कौन\s*हैं|तुम\s*कौन\s*हो/i;

const WELLBEING_RE =
  /\b(how\s+are\s+you|how\s+r\s+u|how'?s\s+it\s+going|how\s+have\s+you\s+been|how\s+is\s+your\s+day|what'?s\s+up|wassup|sup|kaise\s+ho|kaisi\s+ho|kaise\s+hain|kya\s+haal\s+hai|sab\s+theek|como\s+estas|cómo\s+estás|ca\s+va|ça\s+va)\b|कैसे\s*हैं|कैसे\s*हो|क्या\s*हाल/i;

const COMPLIMENT_RE =
  /\b(you(?:'re|\s+are)\s+(?:so\s+|very\s+)?(?:sweet|kind|awesome|amazing|nice|great|helpful|cool|the\s+best|lovely|smart|friendly)|love\s+(?:this|you|it)|great\s+job|well\s+done|so\s+helpful|bahut\s+achha|bahut\s+badhiya|mast\s+hai|shandar|amazing|awesome|wonderful|lovely)\b/i;

const PURE_GREETING_RE =
  /^(?:hi+|he+y+|he+llo+|hlo+|yo+|hola+|bonjour|salut|namaste|namaskar|pranam|ram\s*ram|radhe\s*radhe|salaam|assalam\w*\s*(?:alaikum)?|good\s*(?:morning|afternoon|evening|day)|gm|sup|greetings?|hi\s+there|hello\s+there|hey\s+there|hi\s+ji|hello\s+ji|namaste\s+ji)(?:[\s!.,?🙏👋😊✨🎉]*)$/i;

const LEADING_GREETING_RE =
  /\b(hi+|he+y+|he+llo+|hlo+|namaste|namaskar|good\s*(?:morning|afternoon|evening)|hola|bonjour|salaam|assalam)\b/i;

const HINGLISH_MARKERS_RE =
  /\b(kaise|kaisi|kya|haal|bhai|bhaiya|yaar|dost|shukriya|dhanyavaad|dhanyawad|badhai|mubarak|janamdin|theek|thik|achha|accha|badhiya|bahut|aap|tum|mera|meri|mere|hoon|hun|hai|hain|ji|na|aur|batao|bataiye|milte|phir|kal|aaj|alvida)\b/i;

const HINDI_SCRIPT_RE = /[\u0900-\u097F]/;
const SPANISH_MARKERS_RE = /\b(hola|gracias|feliz|cumpleaños|cumpleanos|como estas|cómo estás|adios|buenos dias|buenas tardes|buenas noches|felicidades)\b/i;

export function detectConversationalLanguage(
  text: string,
  hint?: string
): 'en' | 'hi-Latn' | 'hi' | 'es' {
  if (HINDI_SCRIPT_RE.test(text)) return 'hi';
  if (HINGLISH_MARKERS_RE.test(text)) return 'hi-Latn';
  if (SPANISH_MARKERS_RE.test(text)) return 'es';
  if (hint === 'hi' || hint === 'hi-Latn' || hint === 'es') return hint;
  return 'en';
}

export function isTransactionalMessage(text: string): boolean {
  return TRANSACTIONAL_BUSINESS_RE.test(text);
}

/**
 * Classifies a message into a human conversational moment, or null if it is
 * clearly a transactional business request (pricing, order tracking, payments, etc.).
 */
export function classifyConversationalMoment(text: string): ConversationalMoment | null {
  const clean = text.trim();
  if (!clean) return null;

  // Celebrations and wishes take top priority (even if prefixed with "hi happy birthday!")
  if (BIRTHDAY_RE.test(clean)) return 'birthday_wish';
  if (CELEBRATION_RE.test(clean)) return 'celebration_wish';

  // Pure greetings or greetings without transactional keywords
  if (PURE_GREETING_RE.test(clean)) return 'greeting';

  // If the message contains clear business/transactional keywords, let business routing handle it
  if (isTransactionalMessage(clean)) {
    return null;
  }

  if (IDENTITY_RE.test(clean)) return 'identity';
  if (FAREWELL_RE.test(clean)) return 'farewell';
  if (GRATITUDE_RE.test(clean)) return 'gratitude';
  if (WELLBEING_RE.test(clean)) return 'wellbeing';
  if (COMPLIMENT_RE.test(clean)) return 'compliment';
  if (LEADING_GREETING_RE.test(clean) && clean.split(/\s+/).length <= 5) return 'greeting';

  return 'open_chat';
}

export function isSocialMoment(moment: ConversationalMoment | null): boolean {
  return (
    moment !== null &&
    moment !== 'open_chat'
  );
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
  // Never override rules whose trigger itself is transactional
  if (isTransactionalMessage(trigger)) return false;

  const triggerMoment = classifyConversationalMoment(trigger);
  return triggerMoment !== null && triggerMoment !== 'open_chat';
}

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
  for (const prev of recentReplies) {
    const prevFp = normalizeReplyFingerprint(prev);
    if (!prevFp) continue;
    if (candidateFp === prevFp) return true;
    if (replyJaccardSimilarity(candidate, prev) >= 0.72) return true;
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

  // Pass 1: find candidates that are neither exact matches nor high-similarity repeats
  const fresh = uniqueCandidates.filter((c) => !isReplyTooSimilar(c, recentReplies));
  if (fresh.length > 0) {
    const idx = Math.abs(seedOffset) % fresh.length;
    return fresh[idx];
  }

  // Pass 2: pick the candidate furthest in history (least recently used)
  let best = uniqueCandidates[0];
  let oldestIndex = Infinity;
  for (const cand of uniqueCandidates) {
    const fp = normalizeReplyFingerprint(cand);
    const foundAt = [...recentReplies]
      .reverse()
      .findIndex((r) => normalizeReplyFingerprint(r) === fp);
    if (foundAt === -1) {
      return cand;
    }
    const recencyScore = -foundAt;
    if (recencyScore < oldestIndex) {
      oldestIndex = recencyScore;
      best = cand;
    }
  }
  return best;
}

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
  let out = baseText.trim();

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

  // 'light' — keep natural single emoji if already present, else add a subtle one on social moments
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
          ? `Hey again! You just made my inbox smile twice — what's on your mind?`
          : `Hey again! Always happy to hear from you — how can I help right now?`;

  return {
    greeting: [
      `Hi! Thank you so much for your message — it's lovely to hear from you. ${toneSignoff}`,
      `Hey there! So glad you dropped a message. Tell me what's on your mind and I'll be right with you.`,
      `Hello! Thanks for reaching out — I'm ${name}, and I hope you're having a really good day. What can I help with?`,
      secondGreeting,
      `Good to hear from you! Thanks for stopping by — anything I can brighten or help you with today?`,
      `Hi there! Really appreciate you saying hello. Let me know what you'd like to chat about!`,
    ],
    birthday_wish: [
      `Aww, thank you so much for the lovely birthday wishes! That really made my day — hope you're having an amazing day too!`,
      `Thank you kindly! It means a lot that you took a moment to wish me. Wishing you lots of happiness right back!`,
      `That's so sweet of you — thank you for the warm birthday wish! Hope something wonderful happens for you today too.`,
      `Oh, thank you! Hearing birthday wishes like yours truly brings a big smile. Cheers to great days ahead for both of us!`,
      `Really appreciate the birthday love! Thank you so much for remembering and sending such kind words.`,
      `You just made this day even brighter — thank you for the thoughtful wishes! Have a fantastic one yourself.`,
    ],
    celebration_wish: [
      `Thank you so much for those warm wishes! Truly appreciate you celebrating the moment with me — wishing you the very best too!`,
      `That means a lot, thank you! Sending lots of good energy and happy vibes right back your way.`,
      `Aww, thank you for your kindness! Always feels special hearing good wishes like that.`,
      `So thoughtful of you to send wishes! Wishing you joy, success, and plenty of reasons to celebrate as well.`,
      `Huge thank you! Your message really brought a smile — hope life is treating you wonderfully today.`,
    ],
    gratitude: [
      `You're very welcome! I'm always happy to help — just drop a message anytime.`,
      `Anytime at all! Really glad I could be helpful today.`,
      `No need to thank me — it's always a pleasure chatting with you! Let me know if anything else comes up.`,
      `My pleasure! Feel free to reach out whenever you want a hand or just want to say hi.`,
      `So glad to hear that! Wishing you an easy and pleasant rest of your day.`,
    ],
    wellbeing: [
      `I'm doing really well, thanks for asking! How are things going on your side today?`,
      `Feeling great and happy to chat with you! How's your day shaping up?`,
      `All good over here — thanks for checking in! Tell me how you're doing today.`,
      `Doing wonderfully, especially now that you popped in to say hi! Anything exciting happening for you today?`,
      `Pretty great, thank you! Hope you're having a relaxed and happy day yourself.`,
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
      `Hi! Message karne ke liye bahut shukriya — kaise ho aaj? Bataiye, main aapki kaise madad kar sakta hoon?`,
      `Hello ji! Aapka message dekh kar bahut achha laga. Sab badhiya chal raha hai?`,
      `Hey! Welcome — main ${name} hoon. Aaj din kaisa ja raha hai aapka?`,
      `Namaste! Phir se baat karke khushi hui. Bataiye, kya baat hai aaj?`,
      `Hi there! Shukriya hello bolne ke liye — kuch poochna ho ya bas baat karni ho, main yahin hoon!`,
    ],
    birthday_wish: [
      `Aww, birthday wishes ke liye dil se bahut shukriya! Aapka message dekh kar din ban gaya — aapka din bhi shandar guzre!`,
      `Bahut-bahut shukriya yaar! Yaad rakhne aur itni pyaari wish bhejne ke liye dil se thank you.`,
      `Thank you so much! Aisi acchi wishes sun kar sach mein bahut khushi hui. Aap bhi hamesha khush raho!`,
      `Dil se shukriya itni warm birthday wish ke liye! Aapko bhi dher saari khushiyan milti rahein.`,
      `Itna sweet message bhejne ke liye thank you! Aapka bhi aane wala waqt bahut zabardast ho.`,
    ],
    celebration_wish: [
      `Bahut shukriya in pyaari shubhkamnaon ke liye! Aapko bhi dil se dher saari badhai aur khushiyan!`,
      `Thank you so much! Aapki wishes padh kar sach mein bahut achha laga. Aapka din bhi shandar rahe!`,
      `Dil se shukriya! Hamesha aise hi positive aur khush raho aap.`,
      `Aww, yaad rakh kar wish karne ke liye bahut thank you! Sab kuch badhiya hota rahe aapke saath.`,
    ],
    gratitude: [
      `Arre bilkul welcome! Kabhi bhi koi baat ho ya help chahiye ho, bejhijhak message kar dena.`,
      `Koi baat nahi ji, mujhe khushi hui baat karke! Aapka din bahut achha rahe.`,
      `Arey thank you kis baat ka — hamesha haazir hoon! Aur kuch chahiye ho toh zaroor batana.`,
      `Dil se welcome! Jab bhi baat karni ho, bas ek hi bol dena.`,
    ],
    wellbeing: [
      `Main bilkul theek hoon, poochne ke liye shukriya! Aap sunao, aap kaise ho aur din kaisa chal raha hai?`,
      `Sab ekdum badhiya chal raha hai! Aapki taraf sab theek hai na?`,
      `Bilkul mast hoon, aap se baat karke aur bhi achha laga! Batao kya haal-chaal hain?`,
      `Main badhiya hoon ji! Aaj aapka plan kya hai?`,
    ],
    farewell: [
      `Apna dhyaan rakhna! Baat karke bahut achha laga, phir milte hain jaldi.`,
      `Bye ji! Aapka baaki din bahut sukoon aur khushiyon bhara rahe.`,
      `Chalo phir baat karte hain! Take care, jab man kare message kar dena.`,
      `Alvida abhi ke liye — hamesha muskurate rehna!`,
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
}): { reply: string; moment: ConversationalMoment; language: 'en' | 'hi-Latn' | 'hi' | 'es' } {
  const persona = sanitizePersonaConfig(params.persona);
  const language = detectConversationalLanguage(params.text, params.language);
  const moment = params.moment || classifyConversationalMoment(params.text) || 'open_chat';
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

  return { reply: finalReply, moment, language };
}

export function buildConversationalSystemInstruction(params: {
  persona?: Partial<AssistantPersonaConfig>;
  languageDirective: string;
  moment?: ConversationalMoment | null;
  recentReplies?: string[];
  businessContext?: string;
  welcomeMessage?: string;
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
    `You are ${persona.assistantName}, a real-feeling conversational assistant chatting one-on-one.`,
    `Tone & Personality: ${toneGuide[persona.tone]}.`,
    emojiGuide[persona.emojiStyle],
    persona.customInstructions ? `Extra Personal Style Notes: ${persona.customInstructions}` : '',
    params.businessContext ? `Optional Business Context (use only if directly relevant): ${params.businessContext}` : '',
    params.welcomeMessage ? `Store Welcome Note: ${params.welcomeMessage}` : '',
    `Current Moment: ${momentHint}`,
    recentList
      ? `ANTI-REPETITION RULE (CRITICAL): You already sent these replies earlier in this chat. Do NOT repeat them, do NOT reuse the same opening phrase, and write something genuinely fresh and natural:\n${recentList}`
      : 'Write a fresh, genuine, human-sounding reply — never sound like a canned template or IVR script.',
    `Language Rule: ${params.languageDirective}`,
    'Keep it concise and natural (1-3 sentences, like a real WhatsApp message). Never output JSON, markdown headers, bracketed labels, or system jargon.',
  ]
    .filter(Boolean)
    .join('\n');
}
