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
  const clean = transliterateToPhoneticLatin(text);
  const tokens = clean.split(' ').filter(Boolean);
  const found: IntentKey[] = [];
  const negated = new Set<IntentKey>();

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

export function matchKeywordIntelligent(
  incomingText: string,
  rules: KeywordRule[]
): IntelligentMatchResult {
  const language = detectMessageLanguage(incomingText);
  const rawLower = incomingText.trim().toLowerCase().replace(/^\/+/, '');
  const phoneticMsg = transliterateToPhoneticLatin(incomingText);
  const msgTokens = phoneticMsg.split(' ').filter(Boolean);
  const filteredMsgTokens = msgTokens.filter((t) => !STOP_WORDS.has(t));
  const activeTokens = filteredMsgTokens.length > 0 ? filteredMsgTokens : msgTokens;
  const msgSkeletons = activeTokens.map((t) => phoneticSkeleton(t)).filter(Boolean);
  const intentAnalysis = analyzeIntentsWithNegation(incomingText);
  const msgIntents =
    intentAnalysis.substantiveIntents.length > 0
      ? intentAnalysis.substantiveIntents
      : intentAnalysis.allIntents;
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

  const scoredRules: Array<{ rule: KeywordRule; score: number; algo: MatchAlgorithm }> = [];

  for (const rule of rules) {
    const rawTrigger = (rule.trigger || '').trim().toLowerCase().replace(/^\/+/, '');
    if (!rawTrigger) continue;
    const phoneticTrig = transliterateToPhoneticLatin(rawTrigger);
    const trigTokens = phoneticTrig.split(' ').filter(Boolean);
    const trigSkeletons = trigTokens.map((t) => phoneticSkeleton(t)).filter(Boolean);
    const trigIntents = inferMessageIntents(rawTrigger);

    let score = 0;
    let algo: MatchAlgorithm | null = null;

    if (rule.matchType === 'exact') {
      if (rawLower === rawTrigger || (phoneticMsg && phoneticMsg === phoneticTrig)) {
        score = 1.0;
        algo = 'exact';
      } else if (
        msgTokens.length === trigTokens.length &&
        msgSkeletons.join(' ') === trigSkeletons.join(' ') &&
        trigSkeletons.join('').length >= 3
      ) {
        score = 0.92;
        algo = 'phonetic_hinglish';
      } else {
        const dlSim = damerauLevenshteinSimilarity(phoneticMsg, phoneticTrig);
        const jwSim = jaroWinklerSimilarity(collapseElongatedToken(phoneticMsg), phoneticTrig);
        const bestSim = Math.max(dlSim, jwSim * 0.96);
        if (bestSim >= 0.84) {
          score = bestSim;
          algo = 'fuzzy_levenshtein';
        }
      }
    } else {
      // 1. Exact or direct substring
      if (rawLower === rawTrigger || phoneticMsg === phoneticTrig) {
        score = 1.0;
        algo = 'exact';
      } else if (rawLower.includes(rawTrigger) || (phoneticTrig && phoneticMsg.includes(phoneticTrig))) {
        score = 0.96;
        algo = 'substring';
      } else {
        // 2. Phonetic & Hinglish consonant skeleton matching
        let phoneticHits = 0;
        for (const tSk of trigSkeletons) {
          if (tSk.length < 2) continue;
          if (
            msgSkeletons.some(
              (mSk) =>
                mSk === tSk ||
                (mSk.length >= 4 && tSk.length >= 4 && damerauLevenshteinSimilarity(mSk, tSk) >= 0.85)
            )
          ) {
            phoneticHits++;
          }
        }
        if (trigSkeletons.length > 0 && phoneticHits === trigSkeletons.length) {
          score = algorithmProfile === 'phonetic_multilingual' ? 0.93 : 0.9;
          algo = 'phonetic_hinglish';
        }

        // 3. Semantic cross-lingual intent bridge (adaptive threshold by scenario profile)
        if (score < 0.89 && trigIntents.length > 0) {
          const sharedIntent = trigIntents.find((ti) => msgIntents.includes(ti));
          if (sharedIntent) {
            // Boost primary substantive intent over secondary intents
            const intentRank = msgIntents.indexOf(sharedIntent);
            const rankBoost = intentRank === 0 ? 0.02 : 0;
            const baseIntentScore =
              algorithmProfile === 'phonetic_multilingual'
                ? 0.9
                : algorithmProfile === 'conversational_multi'
                  ? 0.88
                  : 0.85;
            if (baseIntentScore + rankBoost > score) {
              score = baseIntentScore + rankBoost;
              algo = 'semantic_intent';
            }
          }
        }

        // 4. Hybrid Damerau-Levenshtein + Jaro-Winkler typo recovery
        if (score < 0.84 && trigTokens.length > 0) {
          let totalBestSim = 0;
          let matchedTokens = 0;
          for (const tTok of trigTokens) {
            if (tTok.length < 4) continue;
            matchedTokens++;
            let maxTokSim = 0;
            for (const mTok of activeTokens) {
              const collapsedM = collapseElongatedToken(mTok);
              const dl = damerauLevenshteinSimilarity(mTok, tTok);
              const dlCollapsed = damerauLevenshteinSimilarity(collapsedM, tTok);
              const jw = jaroWinklerSimilarity(collapsedM, tTok);
              const combined = Math.max(dl, dlCollapsed, algorithmProfile === 'typo_noisy' ? jw * 0.94 : jw * 0.9);
              if (combined > maxTokSim) maxTokSim = combined;
            }
            totalBestSim += maxTokSim;
          }
          const avgSim = matchedTokens > 0 ? totalBestSim / matchedTokens : 0;
          if (avgSim >= 0.78 && avgSim > score) {
            score = avgSim;
            algo = 'fuzzy_levenshtein';
          }
        }
      }
    }

    if (score >= 0.76 && algo) {
      scoredRules.push({ rule, score, algo });
    }
  }

  scoredRules.sort((a, b) => b.score - a.score);
  const best = scoredRules[0] || null;
  const secondCandidate =
    scoredRules.find(
      (candidate) =>
        best &&
        candidate.rule.id !== best.rule.id &&
        candidate.score >= 0.84 &&
        candidate.rule.reply.trim() !== best.rule.reply.trim()
    ) || null;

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
