import type { UiLanguageCode } from './geoCurrency';
import type { KeywordRule } from './quotaRules';

export type BotLanguageCode = UiLanguageCode;
export type IntentKey =
  | 'pricing'
  | 'hours'
  | 'order_track'
  | 'shipping'
  | 'returns'
  | 'booking'
  | 'location'
  | 'human_agent'
  | 'discount'
  | 'payment'
  | 'review'
  | 'greeting'
  | 'thanks';

export type MatchAlgorithm =
  | 'exact'
  | 'substring'
  | 'phonetic_hinglish'
  | 'fuzzy_levenshtein'
  | 'semantic_intent';

export type ScenarioAlgorithmProfile =
  | 'command_exact'
  | 'phonetic_multilingual'
  | 'conversational_multi'
  | 'typo_noisy';

export interface ExtractedEntities {
  orderId: string | null;
  timePreference: string | null;
  email: string | null;
  phone: string | null;
  budgetMention: string | null;
}

export interface LanguageDetectionResult {
  code: BotLanguageCode;
  label: string;
  script: 'latin' | 'devanagari' | 'arabic';
  isPhonetic: boolean;
}

export interface IntelligentMatchResult {
  rule: KeywordRule | null;
  secondaryRule: KeywordRule | null;
  confidence: number;
  algorithm: MatchAlgorithm | null;
  algorithmProfile: ScenarioAlgorithmProfile;
  inferredIntent: IntentKey | null;
  allIntents: IntentKey[];
  negatedIntents: IntentKey[];
  entities: ExtractedEntities;
  normalizedPhonetic: string;
  language: LanguageDetectionResult;
}

// Devanagari (Hindi / Marathi) phonetic Romanizer
const DEVANAGARI_CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h',
  ड़: 'd', ढ़: 'dh', क़: 'k', ख़: 'kh', ग़: 'g', ज़: 'z', फ़: 'f',
};

const DEVANAGARI_VOWELS: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo',
  ऋ: 'ri', ए: 'e', ऐ: 'ai', ऑ: 'o', ओ: 'o', औ: 'au',
  अं: 'an', अः: 'ah',
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo',
  'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ॉ': 'o', 'ो': 'o', 'ौ': 'au',
  'ं': 'n', 'ँ': 'n', 'ः': 'h',
};

const ARABIC_TO_LATIN: Record<string, string> = {
  ا: 'a', أ: 'a', إ: 'i', آ: 'aa', ى: 'a', ة: 'a',
  ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh',
  د: 'd', ذ: 'dh', ر: 'r', ز: 'z', س: 's', ش: 'sh',
  ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: 'a', غ: 'gh',
  ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n',
  ه: 'h', و: 'u', ي: 'i', ئ: 'y', ؤ: 'u', ء: 'a',
};

export function transliterateToPhoneticLatin(input: string): string {
  const nfd = input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let out = '';
  const chars = Array.from(nfd);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] || '';

    if (DEVANAGARI_VOWELS[ch]) {
      out += DEVANAGARI_VOWELS[ch];
      continue;
    }
    if (DEVANAGARI_CONSONANTS[ch]) {
      out += DEVANAGARI_CONSONANTS[ch];
      if (next === '्') {
        i++; // virama suppresses inherent 'a'
      } else if (DEVANAGARI_MATRAS[next]) {
        out += DEVANAGARI_MATRAS[next];
        i++;
      } else {
        out += 'a';
      }
      continue;
    }
    if (DEVANAGARI_MATRAS[ch]) {
      out += DEVANAGARI_MATRAS[ch];
      continue;
    }
    if (ARABIC_TO_LATIN[ch]) {
      out += ARABIC_TO_LATIN[ch];
      continue;
    }
    out += ch;
  }

  // Arabizi numeral-to-phoneme decoding inside words (e.g. mar7aba -> marhaba, s3r -> sar)
  const withArabizi = out
    .toLowerCase()
    .replace(/([a-z])3([a-z])/g, '$1a$2')
    .replace(/\b3([a-z])/g, 'a$1')
    .replace(/([a-z])7([a-z])/g, '$1h$2')
    .replace(/([a-z])5([a-z])/g, '$1kh$2')
    .replace(/([a-z])2([a-z])/g, '$1a$2')
    .replace(/([a-z])9([a-z])/g, '$1k$2');

  return withArabizi
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function phoneticSkeleton(word: string): string {
  const clean = transliterateToPhoneticLatin(word).replace(/[^a-z0-9]/g, '');
  if (!clean) return '';
  if (clean.length <= 2) return clean;

  // Collapse repeated letters ("hellooo" -> "helo", "kyaaa" -> "kya")
  let s = clean.replace(/(.)\1+/g, '$1');

  // Normalize South Asian, Arabic, and Romance phonetic equivalents
  s = s
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/jh/g, 'j')
    .replace(/chh/g, 'c')
    .replace(/ch/g, 'c')
    .replace(/sh/g, 's')
    .replace(/zh/g, 'z')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/ai/g, 'e')
    .replace(/au/g, 'o')
    .replace(/q/g, 'k')
    .replace(/w/g, 'v')
    .replace(/z/g, 's')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k');

  const first = s[0];
  const tail = s.slice(1).replace(/[aeiouyh]/g, '');
  return (first + tail).slice(0, 10);
}

const HINGLISH_MARKERS = new Set([
  'kya', 'hai', 'hain', 'nahi', 'nhi', 'nai', 'bhai', 'bhaiya', 'yaar', 'yar',
  'karo', 'kro', 'karna', 'krna', 'chahiye', 'chahie', 'kitna', 'kitne', 'kitni',
  'kimat', 'keemat', 'daam', 'dam', 'paisa', 'paise', 'pese', 'kharcha',
  'kaha', 'kahan', 'kab', 'kb', 'kaise', 'kese', 'batao', 'btao', 'bataiye', 'btaiye',
  'madad', 'shukriya', 'dhanyavaad', 'dhanyawad', 'acha', 'achha', 'accha',
  'theek', 'thik', 'jaldi', 'jldi', 'abhi', 'mera', 'meri', 'mere', 'aapka', 'apka',
  'tumhara', 'hoga', 'hogi', 'lagega', 'wapas', 'vapas', 'samay', 'waqt', 'samajh',
  'dijiye', 'dena', 'dedo', 'de', 'mil', 'milega', 'milegi', 'aayega', 'ayega',
  'chalta', 'band', 'khulta', 'khula', 'bahut', 'bht', 'bohot', 'zyada', 'kam',
  'sasta', 'mehenga', 'mehnga', 'namaste', 'namaskar', 'pranam', 'haan', 'han', 'ji',
  'gussa', 'bekar', 'bakwas', 'kharab', 'pareshan', 'dikkat', 'samasya', 'aur',
  'bhejo', 'bhej', 'ya', 'bhugtan', 'pasand',
]);

const SPANISH_MARKERS = new Set([
  'hola', 'precio', 'cuanto', 'cuesta', 'horario', 'gracias', 'ayuda', 'pedido',
  'envio', 'devolucion', 'cita', 'donde', 'cuando', 'quiero', 'por', 'favor', 'tengo',
  'urgente', 'malo', 'problema', 'agente', 'hablar', 'descuento', 'barato',
]);

const FRENCH_MARKERS = new Set([
  'bonjour', 'salut', 'prix', 'combien', 'horaire', 'merci', 'aide', 'commande',
  'livraison', 'retour', 'remboursement', 'rendez', 'vous', 'svp', 'urgent', 'probleme',
]);

const PORTUGUESE_MARKERS = new Set([
  'ola', 'preco', 'quanto', 'custa', 'horario', 'obrigado', 'ajuda', 'pedido',
  'entrega', 'devolucao', 'agendar', 'onde', 'quero', 'urgente', 'problema', 'atendente',
]);

const INDONESIAN_MARKERS = new Set([
  'halo', 'selamat', 'harga', 'berapa', 'jam', 'buka', 'terima', 'kasih', 'bantuan',
  'pesanan', 'kirim', 'pengiriman', 'kembali', 'lokasi', 'tolong', 'cepat', 'kapan', 'mau',
]);

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'am', 'be', 'to', 'of', 'in', 'for', 'on', 'with',
  'and', 'or', 'please', 'can', 'you', 'i', 'me', 'my', 'your', 'about', 'what',
  'hai', 'hain', 'ka', 'ke', 'ki', 'ko', 'se', 'me', 'mein', 'aur', 'par', 'kya',
  'el', 'la', 'los', 'de', 'y', 'por', 'favor', 'le', 'les', 'et', 'pour',
]);

const NEGATION_TOKENS = new Set([
  'not', 'dont', 'never', 'no', 'neither', 'without', 'cancel', 'stop',
  'nahi', 'nhi', 'nai', 'mat', 'bina', 'na',
  'nunca', 'tampoco', 'sin', 'pas', 'jamais', 'sans', 'tidak', 'bukan', 'jangan',
]);

export function detectMessageLanguage(text: string): LanguageDetectionResult {
  if (/[\u0900-\u097F]/.test(text)) {
    return { code: 'hi', label: 'Hindi (हिन्दी)', script: 'devanagari', isPhonetic: false };
  }
  if (/[\u0600-\u06FF]/.test(text)) {
    return { code: 'ar', label: 'Arabic (العربية)', script: 'arabic', isPhonetic: false };
  }

  const normalized = transliterateToPhoneticLatin(text);
  const tokens = normalized.split(' ').filter(Boolean);

  let hiScore = 0;
  let esScore = 0;
  let frScore = 0;
  let ptScore = 0;
  let idScore = 0;

  for (const tok of tokens) {
    if (HINGLISH_MARKERS.has(tok)) hiScore += 2;
    if (SPANISH_MARKERS.has(tok)) esScore += 2;
    if (FRENCH_MARKERS.has(tok)) frScore += 2;
    if (PORTUGUESE_MARKERS.has(tok)) ptScore += 2;
    if (INDONESIAN_MARKERS.has(tok)) idScore += 2;
  }

  if (/\b[a-z]*[23579][a-z]+\b/i.test(text)) {
    return { code: 'ar', label: 'Arabizi (Phonetic)', script: 'latin', isPhonetic: true };
  }

  const best = Math.max(hiScore, esScore, frScore, ptScore, idScore);
  if (best >= 2) {
    if (hiScore === best) {
      return { code: 'hi-Latn', label: 'Hinglish (Phonetic)', script: 'latin', isPhonetic: true };
    }
    if (esScore === best) return { code: 'es', label: 'Español', script: 'latin', isPhonetic: false };
    if (frScore === best) return { code: 'fr', label: 'Français', script: 'latin', isPhonetic: false };
    if (ptScore === best) return { code: 'pt', label: 'Português', script: 'latin', isPhonetic: false };
    if (idScore === best) return { code: 'id', label: 'Bahasa Indonesia', script: 'latin', isPhonetic: false };
  }

  return { code: 'en', label: 'English', script: 'latin', isPhonetic: false };
}

export const INTENT_LEXICON: Record<IntentKey, string[]> = {
  pricing: [
    'price', 'pricing', 'cost', 'rate', 'rates', 'fee', 'fees', 'charge', 'charges', 'plan', 'plans', 'tariff', 'quote', 'budget', 'package',
    'kimat', 'keemat', 'daam', 'dam', 'bhav', 'paisa', 'paise', 'kitna', 'kitne', 'kharcha', 'rupay', 'rupee',
    'precio', 'cuanto', 'cuesta', 'tarifa', 'prix', 'combien', 'tarif', 'preco', 'valor', 'harga', 'berapa', 'biaya',
    'sar', 'siar', 'bikam', 'kam',
  ],
  hours: [
    'hour', 'hours', 'timing', 'timings', 'open', 'close', 'schedule', 'working', 'time', 'available',
    'samay', 'waqt', 'kab', 'khulta', 'khula', 'band',
    'horario', 'hora', 'horaire', 'jam', 'buka', 'tutup', 'saat', 'waat',
  ],
  order_track: [
    'track', 'tracking', 'status', 'order', 'package', 'parcel', 'delivery', 'where', 'invoice', 'receipt',
    'ordar', 'kaha', 'kahan', 'pahucha', 'aayega', 'ayega', 'saman', 'docket', 'awb',
    'pedido', 'rastreo', 'seguir', 'commande', 'suivi', 'livraison', 'lacak', 'pesanan', 'talab', 'win',
  ],
  shipping: [
    'ship', 'shipping', 'deliver', 'delivery', 'dispatch', 'courier', 'express', 'eta', 'arrive',
    'bhejo', 'bhejoge', 'pahuchega', 'courier', 'envio', 'entrega', 'kirim', 'pengiriman', 'shahn',
  ],
  returns: [
    'return', 'returns', 'refund', 'refunds', 'exchange', 'replace', 'cancel', 'warranty', 'moneyback', 'broken', 'damaged', 'defective',
    'wapas', 'vapas', 'lotana', 'badalna', 'toota', 'kharab',
    'devolucion', 'reembolso', 'retour', 'remboursement', 'devolucao', 'kembali', 'retur', 'istirjaa',
  ],
  booking: [
    'book', 'booking', 'appointment', 'slot', 'reserve', 'reservation', 'schedule', 'demo', 'visit', 'consult', 'meeting', 'table', 'room',
    'milna', 'cita', 'agendar', 'rendez', 'reserver', 'reservasi', 'jadwal', 'hajz', 'mawid',
  ],
  location: [
    'location', 'address', 'directions', 'map', 'branch', 'office', 'store', 'shop', 'nearby', 'reach',
    'pata', 'dukaan', 'dukan', 'jagah', 'ubicacion', 'direccion', 'adresse', 'endereco', 'alamat', 'lokasi', 'mawqi', 'unwan',
  ],
  human_agent: [
    'agent', 'human', 'support', 'manager', 'executive', 'representative', 'person', 'help', 'call', 'callback', 'team', 'speak', 'talk',
    'madad', 'insaan', 'baat', 'admi', 'sahayata', 'ayuda', 'agente', 'soporte', 'aide', 'ajuda', 'bantuan', 'musaada', 'mowazaf',
  ],
  discount: [
    'discount', 'offer', 'coupon', 'promo', 'deal', 'cheaper', 'negotiate', 'trial', 'sale', 'free',
    'chhoot', 'choot', 'sasta', 'mehenga', 'mehnga', 'kam', 'descuento', 'remise', 'desconto', 'diskon', 'khasm',
  ],
  payment: [
    'pay', 'payment', 'payments', 'upi', 'qr', 'qrcode', 'scanner', 'scan', 'bank', 'account', 'ifsc', 'iban', 'swift',
    'transfer', 'gpay', 'phonepe', 'paytm', 'bhim', 'link', 'checkout', 'cod', 'bill', 'billing', 'due', 'balance',
    'bhugtan', 'bhejna', 'bhej', 'pagar', 'pago', 'paiement', 'payer', 'pagamento', 'bayar', 'tagihan', 'dafa',
  ],
  review: [
    'review', 'feedback', 'rating', 'rate', 'star', 'stars', 'experience', 'quality', 'satisfaction', 'recommend',
    'pasand', 'kaisa', 'kaisi', 'anubhav', 'resena', 'opinion', 'avis', 'avaliacao', 'ulasan', 'nilai', 'taqyim',
  ],
  greeting: [
    'hi', 'hello', 'hey', 'hii', 'hiii', 'helo', 'namaste', 'namaskar', 'pranam', 'hola', 'bonjour', 'salut', 'marhaba', 'salam', 'ola', 'halo',
  ],
  thanks: [
    'thanks', 'thank', 'thx', 'tx', 'ty', 'shukriya', 'dhanyavaad', 'dhanyawad', 'gracias', 'merci', 'obrigado', 'terima', 'kasih', 'shukran',
  ],
};

const SKELETON_TO_INTENT = new Map<string, IntentKey>();
const TOKEN_TO_INTENT = new Map<string, IntentKey>();

for (const [intent, words] of Object.entries(INTENT_LEXICON) as Array<[IntentKey, string[]]>) {
  for (const w of words) {
    TOKEN_TO_INTENT.set(w, intent);
    const sk = phoneticSkeleton(w);
    if (sk.length >= 2 && !SKELETON_TO_INTENT.has(sk)) {
      SKELETON_TO_INTENT.set(sk, intent);
    }
  }
}

export function extractCustomerEntities(rawText: string): ExtractedEntities {
  const emailMatch = rawText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const phoneMatch = rawText.match(/(?:\+?\d[\d\s-]{7,15}\d)/);

  // Order ID patterns: #ORD-1042, ORD1042, order #12345, order id AB-992
  const explicitOrderMatch =
    rawText.match(/(?:#|ord(?:er)?[\s:#-]*)([A-Za-z]{0,4}-?\d{3,10})\b/i) ||
    rawText.match(/\b([A-Z]{2,4}-\d{3,8})\b/);

  const timeMatch = rawText.match(
    /\b(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|morning|afternoon|evening|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|kal|aaj|subah|shaam|sham|dopahar|manana|demain|besok)\b/i
  );

  const budgetMatch = rawText.match(
    /(?:[$₹€£¥]\s?\d+(?:[.,]\d+)?|\b\d+(?:[.,]\d+)?\s?(?:usd|inr|eur|gbp|aed|rs|rupees|dollars)\b)/i
  );

  return {
    orderId: explicitOrderMatch ? explicitOrderMatch[1].toUpperCase() : null,
    timePreference: timeMatch ? timeMatch[0] : null,
    email: emailMatch ? emailMatch[0] : null,
    phone: phoneMatch ? phoneMatch[0].trim() : null,
    budgetMention: budgetMatch ? budgetMatch[0] : null,
  };
}

export function analyzeIntentsWithNegation(text: string): {
  allIntents: IntentKey[];
  substantiveIntents: IntentKey[];
  negatedIntents: IntentKey[];
} {
  const found: IntentKey[] = [];
  const negated = new Set<IntentKey>();
  // Punctuation and contrast boundaries end a local negation scope.
  const clauses = text.replace(/\b(?:but|instead|however|lekin)\b/gi, ',').split(/[,;.!?।]+/);
  for (const clause of clauses) {
    const tokens = transliterateToPhoneticLatin(clause.replace(/don['’]t/gi,'dont')).split(' ').filter(Boolean);
    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      let matchedIntent = TOKEN_TO_INTENT.get(tok);
      if (!matchedIntent) {
        const sk = phoneticSkeleton(tok);
        matchedIntent = sk ? SKELETON_TO_INTENT.get(sk) : undefined;
      }
      if (matchedIntent) {
        if (!found.includes(matchedIntent)) {
          found.push(matchedIntent);
        }
        const prev1 = idx > 0 ? tokens[idx - 1] : '';
        const prev2 = idx > 1 ? tokens[idx - 2] : '';
        if (
          (NEGATION_TOKENS.has(prev1) || NEGATION_TOKENS.has(prev2)) &&
          matchedIntent !== 'greeting' &&
          matchedIntent !== 'thanks'
        ) {
          negated.add(matchedIntent);
        }
      }
    }
  }

  const substantiveIntents = found.filter((i) => i !== 'greeting' && i !== 'thanks');
  return {
    allIntents: found,
    substantiveIntents,
    negatedIntents: Array.from(negated),
  };
}

export function inferMessageIntents(text: string): IntentKey[] {
  const { substantiveIntents, allIntents } = analyzeIntentsWithNegation(text);
  return substantiveIntents.length > 0 ? substantiveIntents : allIntents;
}

// Damerau-Levenshtein similarity (normalized 0..1)
export function damerauLevenshteinSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > Math.max(lenA, lenB) * 0.55) return 0;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () => new Array(lenB + 1).fill(0));
  for (let i = 0; i <= lenA; i++) dp[i][0] = i;
  for (let j = 0; j <= lenB; j++) dp[0][j] = j;

  for (let i = 1; i <= lenA; i++) {
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + cost);
      }
    }
  }

  const dist = dp[lenA][lenB];
  return Math.max(0, 1 - dist / Math.max(lenA, lenB));
}

// Jaro-Winkler similarity (excellent for short customer keywords & transposed prefixes)
export function jaroWinklerSimilarity(s1: string, s2: string): number {
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;

  const len1 = s1.length;
  const len2 = s2.length;
  const matchWindow = Math.max(0, Math.floor(Math.max(len1, len2) / 2) - 1);
  const s1Matches = new Array<boolean>(len1).fill(false);
  const s2Matches = new Array<boolean>(len2).fill(false);

  let matches = 0;
  for (let i = 0; i < len1; i++) {
    const start = Math.max(0, i - matchWindow);
    const end = Math.min(i + matchWindow + 1, len2);
    for (let j = start; j < end; j++) {
      if (s2Matches[j]) continue;
      if (s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let t = 0;
  let k = 0;
  for (let i = 0; i < len1; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }

  const jaro = (matches / len1 + matches / len2 + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, len1, len2); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

export function selectScenarioProfile(
  rawText: string,
  language: LanguageDetectionResult,
  tokens: string[]
): ScenarioAlgorithmProfile {
  if (language.isPhonetic || language.code !== 'en') {
    return 'phonetic_multilingual';
  }
  if (/(.)\1{2,}/.test(rawText.toLowerCase())) {
    return 'typo_noisy';
  }
  if (tokens.length <= 2 || rawText.trim().startsWith('/')) {
    return 'command_exact';
  }
  return 'conversational_multi';
}

function collapseElongatedToken(tok: string): string {
  return tok.replace(/(.)\1+/g, '$1');
}

/** Preserve all scripts; normalize case, accents on Latin letters, punctuation and whitespace. */
export function normalizeMatchingText(value: string): string {
  return value.normalize('NFKC').toLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export function characterNgramDice(a: string, b: string, n = 2): number {
  const left = Array.from(a), right = Array.from(b);
  if (!left.length || !right.length) return 0;
  if (a === b) return 1;
  if (left.length < n || right.length < n) return 0;
  const counts = new Map<string, number>();
  for (let i=0; i<=left.length-n; i++) {
    const gram=left.slice(i,i+n).join('');
    counts.set(gram,(counts.get(gram)||0)+1);
  }
  let overlap=0;
  for (let i=0; i<=right.length-n; i++) {
    const gram=right.slice(i,i+n).join('');
    const remaining=counts.get(gram)||0;
    if (remaining>0) { overlap++; counts.set(gram,remaining-1); }
  }
  return 2*overlap/(left.length+right.length-2*n+2);
}

function containsPhrase(message: string, trigger: string): boolean {
  if (!trigger) return false;
  if ((' '+message+' ').includes(' '+trigger+' ')) return true;
  // Scripts which do not normally separate words with spaces require literal character containment.
  return Array.from(trigger).length>=2 && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{M}]+$/u.test(trigger)
    && message.includes(trigger);
}
function supportsTransliteration(text: string): boolean {
  return Array.from(text).every(ch => !/\p{L}/u.test(ch) || /[\p{Script=Latin}\p{Script=Devanagari}\p{Script=Arabic}]/u.test(ch));
}
function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b || a.length > 100 || b.length > 100) return 0;
  // Length-two commands are deliberately literal except obvious repeated-letter elongation.
  const ca=collapseElongatedToken(a), cb=collapseElongatedToken(b);
  if (ca === cb && ca.length >= 2 && (/(.)\1{2,}/u.test(a) || a.length-b.length>1 || b.length-a.length>1 || (a.length!==b.length && ['hi','ok','hey','helo'].includes(ca)))) return 0.95;
  if (Math.min(a.length,b.length) < 3 || Math.max(a.length,b.length)<4) return 0;
  const maxLength=Math.max(a.length,b.length);
  const maxEdits=maxLength<=7?1:2;
  const dl=damerauLevenshteinSimilarity(a,b);
  const edits=Math.round((1-dl)*maxLength);
  if (edits>maxEdits) return 0;
  const ngram=characterNgramDice(a,b);
  const jw=jaroWinklerSimilarity(a,b);
  // Edit-distance gate prevents high prefix-only or n-gram scores from overriding unrelated words.
  return Math.min(0.95, Math.max(dl, 0.65*dl+0.25*jw+0.10*ngram));
}
function phraseSimilarity(message: string, trigger: string, exact: boolean): number {
  const toks=message.split(' ').filter(Boolean).slice(0,200);
  const target=trigger.split(' ').filter(Boolean);
  if (!target.length || (exact && toks.length!==target.length) || toks.length<target.length) return 0;
  let best=0;
  const windows=exact?1:toks.length-target.length+1;
  for (let offset=0; offset<windows; offset++) {
    const scores=target.map((token,j)=>tokenSimilarity(toks[offset+j],token));
    // Every phrase token must agree; one good token cannot satisfy a multi-word rule.
    if (scores.some(score=>score<0.72)) continue;
    best=Math.max(best,scores.reduce((sum,score)=>sum+score,0)/scores.length);
  }
  return best;
}

export function matchKeywordIntelligent(
  incomingText: string,
  rules: KeywordRule[]
): IntelligentMatchResult {
  const language = detectMessageLanguage(incomingText);
  const rawLower = normalizeMatchingText(incomingText);
  const phoneticMsg = transliterateToPhoneticLatin(incomingText);
  const msgTokens = phoneticMsg.split(' ').filter(Boolean);

  const intentAnalysis = analyzeIntentsWithNegation(incomingText);
  const positiveSubstantive = intentAnalysis.substantiveIntents.filter(i=>!intentAnalysis.negatedIntents.includes(i));
  const msgIntents = positiveSubstantive.length>0 ? positiveSubstantive
    : intentAnalysis.allIntents.filter(i=>!intentAnalysis.negatedIntents.includes(i));
  const entities = extractCustomerEntities(incomingText);
  const algorithmProfile = selectScenarioProfile(incomingText, language, msgTokens);

  if (!rawLower || !Array.isArray(rules) || rules.length === 0) {
    return {
      rule: null,
      secondaryRule: null,
      confidence: 0,
      algorithm: null,
      algorithmProfile,
      inferredIntent: msgIntents[0] || null,
      allIntents: msgIntents,
      negatedIntents: intentAnalysis.negatedIntents,
      entities,
      normalizedPhonetic: phoneticMsg,
      language,
    };
  }

  const scoredRules: Array<{ rule: KeywordRule; score: number; algo: MatchAlgorithm; trigger: string; intents: IntentKey[] }> = [];

  for (const rule of rules.slice(0,50)) {
    const rawTrigger = normalizeMatchingText(rule.trigger || '');
    if (!rawTrigger || !rule.reply?.trim()) continue;
    const exact = rule.matchType === 'exact';
    const canTransliterate = supportsTransliteration(incomingText) && supportsTransliteration(rule.trigger);
    const phoneticTrig = canTransliterate ? transliterateToPhoneticLatin(rawTrigger) : '';
    const trigIntents = inferMessageIntents(rawTrigger);
    let score=0;
    let algo: MatchAlgorithm | null=null;
    const fullEquality=rawLower===rawTrigger;
    const negated=trigIntents.length>0 && trigIntents.every(intent=>intentAnalysis.negatedIntents.includes(intent));
    if (fullEquality) { score=1; algo='exact'; }
    else if (negated) continue;
    else if (canTransliterate && phoneticTrig && phoneticMsg && phoneticMsg===phoneticTrig) { score=0.99; algo='exact'; }
    else if (!exact && (containsPhrase(rawLower,rawTrigger)
      || (canTransliterate && phoneticTrig && containsPhrase(phoneticMsg,phoneticTrig)))) {
      score=0.97; algo='substring';
    } else {
      const lexical=phraseSimilarity(rawLower,rawTrigger,exact);
      const translit=canTransliterate && phoneticMsg && phoneticTrig ? phraseSimilarity(phoneticMsg,phoneticTrig,exact):0;
      const fuzzy=Math.max(lexical,translit);
      if (fuzzy>=0.76) { score=fuzzy; algo='fuzzy_levenshtein'; }

      // Only use phonetic skeletons in supported phonetic/multilingual contexts; match contiguous windows.
      if (canTransliterate && phoneticTrig && phoneticMsg && algorithmProfile==='phonetic_multilingual') {
        const target=phoneticTrig.split(' ').filter(Boolean);
        const source=phoneticMsg.split(' ').filter(Boolean);
        const targetSkeletons=target.map(phoneticSkeleton);
        const windows=exact?(source.length===target.length?1:0):Math.max(0,source.length-target.length+1);
        for(let i=0;i<windows;i++){
          if(targetSkeletons.every((sk,j)=>sk.length>=3 && source[i+j]?.length>=4 && sk===phoneticSkeleton(source[i+j])) && score<0.92) {
            score=0.92; algo='phonetic_hinglish'; break;
          }
        }
      }
      if (!exact && score<0.84 && trigIntents.length>0) {
        const sharedIntent=trigIntents.find(intent=>msgIntents.includes(intent));
        if(sharedIntent) {
          const candidate=(algorithmProfile==='phonetic_multilingual'?0.9:algorithmProfile==='conversational_multi'?0.88:0.85)+(msgIntents.indexOf(sharedIntent)===0?0.02:0);
          if(candidate>score){score=candidate;algo='semantic_intent';}
        }
      }
    }
    if (score>=0.76 && algo) scoredRules.push({rule,score,algo,trigger:rawTrigger,intents:trigIntents});
  }

  scoredRules.sort((a,b)=>b.score-a.score || b.trigger.length-a.trigger.length || a.rule.id.localeCompare(b.rule.id));
  let best: (typeof scoredRules)[number] | null = scoredRules[0] || null;
  const competing=scoredRules[1];
  // A near-tie of nonliteral alternatives with different answers is ambiguous, not a confident reply.
  const independent=(a:typeof scoredRules[number],b:typeof scoredRules[number])=>{
    const shared=a.intents.some(intent=>b.intents.includes(intent));
    if(shared || containsPhrase(a.trigger,b.trigger) || containsPhrase(b.trigger,a.trigger)) return false;
    const literalA=a.algo==='exact'||a.algo==='substring';
    const literalB=b.algo==='exact'||b.algo==='substring';
    return (literalA && literalB) || (a.intents.some(i=>msgIntents.includes(i)) && b.intents.some(i=>msgIntents.includes(i)));
  };
  if(best && competing && best.score<0.96 && best.score-competing.score<0.06 &&
    best.rule.reply.trim()!==competing.rule.reply.trim() && !independent(best,competing)) best=null;
  const secondCandidate = best ? scoredRules.find(candidate=>
    candidate.rule.id!==best!.rule.id && candidate.score>=0.84 &&
    candidate.rule.reply.trim()!==best!.rule.reply.trim() && independent(best!,candidate)
  ) || null : null;

  return {
    rule: best?.rule || null,
    secondaryRule: secondCandidate?.rule || null,
    confidence: best ? Math.round(best.score * 100) / 100 : 0,
    algorithm: best?.algo || null,
    algorithmProfile,
    inferredIntent: msgIntents[0] || null,
    allIntents: msgIntents,
    negatedIntents: intentAnalysis.negatedIntents,
    entities,
    normalizedPhonetic: phoneticMsg,
    language,
  };
}
