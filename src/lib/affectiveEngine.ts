import type { SupportedCurrencyCode, UiLanguageCode } from './geoCurrency';
import { formatUsdPriceInCurrency } from './geoCurrency';
import {
  detectMessageLanguage,
  matchKeywordIntelligent,
  rankContentChunksBySimilarity,
  transliterateToPhoneticLatin,
  type BotLanguageCode,
  type ChunkMatchEvidence,
  type ExtractedEntities,
  type IntentKey,
  type MatchAlgorithm,
  type ScenarioAlgorithmProfile,
} from './intelligentMatcher';
import type { KeywordRule } from './quotaRules';

export type BusinessMode = 'general' | 'support' | 'ecommerce' | 'booking' | 'sales' | 'hospitality';
export type BotResponseLanguage = 'auto' | UiLanguageCode;
export type CustomerEmotion =
  | 'frustrated'
  | 'urgent'
  | 'confused'
  | 'price_sensitive'
  | 'positive_ready'
  | 'neutral';
export type ScenarioStrategy =
  | 'deescalate_empathy'
  | 'fast_track_resolution'
  | 'guided_walkthrough'
  | 'value_anchoring'
  | 'conversion_close'
  | 'warm_assist';

export function isValidBusinessMode(value: unknown): value is BusinessMode {
  return (
    value === 'general' ||
    value === 'support' ||
    value === 'ecommerce' ||
    value === 'booking' ||
    value === 'sales' ||
    value === 'hospitality'
  );
}

export function isValidBotResponseLanguage(value: unknown): value is BotResponseLanguage {
  return (
    value === 'auto' ||
    value === 'en' ||
    value === 'hi' ||
    value === 'hi-Latn' ||
    value === 'es' ||
    value === 'fr' ||
    value === 'ar' ||
    value === 'pt' ||
    value === 'id'
  );
}

export interface InteractiveReplyOption {
  id: string;
  label: string;
  payload: string;
}

export interface ResponseQualityReport {
  score: number; // 0..100
  grade: 'excellent' | 'good' | 'needs_review';
  summaryLabel: string;
  checksPassed: string[];
}

export interface AffectiveAnalysis {
  emotion: CustomerEmotion;
  sentimentScore: number; // -1.0 to +1.0
  urgencyScore: number; // 0 to 100
  churnRisk: 'low' | 'medium' | 'high';
  strategy: ScenarioStrategy;
  detectedLanguage: BotLanguageCode;
  detectedLanguageLabel: string;
  targetLanguage: BotLanguageCode;
  inferredIntent: IntentKey | null;
  allIntents?: IntentKey[];
  matchAlgorithm: MatchAlgorithm | null;
  algorithmProfile?: ScenarioAlgorithmProfile;
  matchConfidence: number;
  matchedTrigger: string | null;
  matchEvidence?: ChunkMatchEvidence | null;
  entities?: ExtractedEntities;
  qualityAssurance?: ResponseQualityReport;
}

export interface AdaptiveScenarioOutput {
  replyText: string;
  analysis: AffectiveAnalysis;
  interactiveOptions: InteractiveReplyOption[];
}

export const BUSINESS_MODE_META: Record<
  BusinessMode,
  { label: string; description: string; defaultTone: string }
> = {
  general: {
    label: 'General',
    description: 'Friendly everyday replies for personal chats, communities, and any business.',
    defaultTone: 'warm, natural, friendly, conversational',
  },
  support: {
    label: 'Customer Support & Helpdesk',
    description: 'Keeps replies calm, clear, and quick to connect customers with your team.',
    defaultTone: 'calm, empathetic, solution-oriented',
  },
  ecommerce: {
    label: 'Online Store & Shopping',
    description: 'Great for order updates, delivery timelines, easy returns, and product questions.',
    defaultTone: 'helpful, reassuring, conversion-friendly',
  },
  booking: {
    label: 'Appointments & Clinics',
    description: 'Makes picking time slots, rescheduling, and finding your address effortless.',
    defaultTone: 'courteous, structured, scheduling-focused',
  },
  sales: {
    label: 'Sales & Consulting',
    description: 'Answers pricing questions warmly in local currency and invites customers to book a demo.',
    defaultTone: 'consultative, transparent, value-driven',
  },
  hospitality: {
    label: 'Restaurants, Hotels & Local',
    description: 'Friendly concierge style for table bookings, opening hours, and directions.',
    defaultTone: 'warm, hospitable, concise',
  },
};

export const FRIENDLY_EMOTION_LABELS: Record<CustomerEmotion, string> = {
  frustrated: 'Needs Extra Care',
  urgent: 'In a Hurry',
  confused: 'Looking for Clarity',
  price_sensitive: 'Comparing Value',
  positive_ready: 'Ready to Move Forward',
  neutral: 'Everyday Question',
};

export const FRIENDLY_STRATEGY_LABELS: Record<ScenarioStrategy, string> = {
  deescalate_empathy: 'Calm & Reassuring',
  fast_track_resolution: 'Priority Fast Help',
  guided_walkthrough: 'Clear Step-by-Step',
  value_anchoring: 'Transparent Value',
  conversion_close: 'Helpful Next Step',
  warm_assist: 'Warm & Friendly',
};

export const FRIENDLY_ALGORITHM_LABELS: Record<MatchAlgorithm | 'context', string> = {
  exact: 'Exact Word Match',
  substring: 'Phrase Match',
  ngram_dice: 'Smart Phrase & Word-Part Match',
  phonetic_hinglish: 'Spoken / Phonetic Match',
  fuzzy_levenshtein: 'Spelling Correction Match',
  semantic_intent: 'Understood Meaning',
  context: 'Smart Context Guide',
};

export function getFriendlyEmotionLabel(emotion: CustomerEmotion | string): string {
  return FRIENDLY_EMOTION_LABELS[emotion as CustomerEmotion] || 'Everyday Question';
}

export function getFriendlyStrategyLabel(strategy: ScenarioStrategy | string): string {
  return FRIENDLY_STRATEGY_LABELS[strategy as ScenarioStrategy] || 'Warm & Friendly';
}

export function getFriendlyMatcherLabel(algo: MatchAlgorithm | null | undefined, confidence = 0): string {
  const label = FRIENDLY_ALGORITHM_LABELS[algo || 'context'];
  if (!algo || confidence <= 0) return label;
  if (confidence >= 0.94) return `${label} (Very Strong)`;
  if (confidence >= 0.85) return `${label} (Strong)`;
  return `${label} (Good)`;
}

const FRUSTRATED_TOKENS = new Set([
  'worst', 'terrible', 'pathetic', 'scam', 'fraud', 'useless', 'angry', 'furious', 'broken', 'disappointed', 'unacceptable',
  'bakwas', 'bekar', 'ghatiya', 'gussa', 'kharab', 'pareshan', 'thak', 'cheat', 'dhokha',
  'horrible', 'estafa', 'basura', 'arnaque', 'nul', 'buruk', 'kecewa', 'sayia', 'mushkila',
]);

const URGENT_TOKENS = new Set([
  'urgent', 'asap', 'immediately', 'emergency', 'late', 'delayed', 'stuck', 'now', 'hurry', 'waiting',
  'jaldi', 'jldi', 'turant', 'abhi', 'fatafat', 'der', 'urgente', 'rapido', 'segera', 'cepat', 'mustajil',
]);

const CONFUSED_TOKENS = new Set([
  'confused', 'how', 'what', 'explain', 'understand', 'help', 'unsure', 'kaise', 'kese', 'samajh', 'matlab',
  'batao', 'btao', 'como', 'explica', 'comment', 'bingung', 'bagaimana', 'kayf',
]);

const PRICE_SENSITIVE_TOKENS = new Set([
  'expensive', 'costly', 'discount', 'cheaper', 'cheap', 'budget', 'free', 'negotiate', 'offer', 'deal',
  'mehenga', 'mehnga', 'sasta', 'kam', 'chhoot', 'choot', 'caro', 'barato', 'descuento', 'cher', 'mahal', 'murah', 'ghali',
]);

const POSITIVE_READY_TOKENS = new Set([
  'great', 'awesome', 'love', 'perfect', 'thanks', 'thank', 'buy', 'purchase', 'ready', 'confirm', 'subscribe', 'interested',
  'badiya', 'badhiya', 'shandar', 'shukriya', 'dhanyavaad', 'khush', 'chahiye', 'lena', 'genial', 'gracias', 'parfait', 'bagus', 'mumtaz',
]);

export function analyzeAffectAndBehavior(params: {
  text: string;
  businessMode: BusinessMode;
  responseLanguage?: BotResponseLanguage;
  matchedIntent?: IntentKey | null;
  matchLanguageCode?: BotLanguageCode;
  matchLanguageLabel?: string;
}): Omit<AffectiveAnalysis, 'matchAlgorithm' | 'matchConfidence' | 'matchedTrigger'> {
  const raw = params.text.trim();
  const phonetic = transliterateToPhoneticLatin(raw);
  const tokens = phonetic.split(' ').filter(Boolean);

  let frustratedHits = 0;
  let urgentHits = 0;
  let confusedHits = 0;
  let priceHits = 0;
  let positiveHits = 0;

  for (const tok of tokens) {
    if (FRUSTRATED_TOKENS.has(tok)) frustratedHits++;
    if (URGENT_TOKENS.has(tok)) urgentHits++;
    if (CONFUSED_TOKENS.has(tok)) confusedHits++;
    if (PRICE_SENSITIVE_TOKENS.has(tok)) priceHits++;
    if (POSITIVE_READY_TOKENS.has(tok)) positiveHits++;
  }

  const exclamationCount = (raw.match(/!/g) || []).length;
  const questionCount = (raw.match(/\?/g) || []).length;
  const upperChars = (raw.match(/[A-Z]/g) || []).length;
  const alphaChars = (raw.match(/[A-Za-z]/g) || []).length;
  const shouting = alphaChars >= 8 && upperChars / alphaChars > 0.65;

  let emotion: CustomerEmotion = 'neutral';
  let sentimentScore = 0;
  let urgencyScore = Math.min(100, urgentHits * 35 + exclamationCount * 15 + (shouting ? 25 : 0));

  if (frustratedHits > 0 || (shouting && exclamationCount >= 2)) {
    emotion = 'frustrated';
    sentimentScore = -0.85;
    urgencyScore = Math.max(urgencyScore, 80);
  } else if (urgentHits > 0 || exclamationCount >= 2) {
    emotion = 'urgent';
    sentimentScore = -0.35;
    urgencyScore = Math.max(urgencyScore, 75);
  } else if (priceHits > 0 || params.matchedIntent === 'discount') {
    emotion = 'price_sensitive';
    sentimentScore = -0.1;
    urgencyScore = Math.max(urgencyScore, 40);
  } else if (confusedHits > 0 || questionCount >= 2) {
    emotion = 'confused';
    sentimentScore = -0.05;
    urgencyScore = Math.max(urgencyScore, 35);
  } else if (positiveHits > 0) {
    emotion = 'positive_ready';
    sentimentScore = 0.8;
    urgencyScore = Math.max(urgencyScore, 30);
  }

  const churnRisk: AffectiveAnalysis['churnRisk'] =
    emotion === 'frustrated' ? 'high' : emotion === 'urgent' || emotion === 'price_sensitive' ? 'medium' : 'low';

  let strategy: ScenarioStrategy = 'warm_assist';
  if (emotion === 'frustrated') {
    strategy = 'deescalate_empathy';
  } else if (emotion === 'urgent') {
    strategy = 'fast_track_resolution';
  } else if (emotion === 'price_sensitive') {
    strategy = 'value_anchoring';
  } else if (emotion === 'confused') {
    strategy = 'guided_walkthrough';
  } else if (
    emotion === 'positive_ready' &&
    (params.businessMode === 'sales' || params.businessMode === 'ecommerce' || params.businessMode === 'booking')
  ) {
    strategy = 'conversion_close';
  }

  const autoDetected =
    !params.matchLanguageCode || !params.matchLanguageLabel
      ? detectMessageLanguage(raw)
      : null;
  const detectedLanguage = params.matchLanguageCode || autoDetected?.code || 'en';
  const targetLanguage: BotLanguageCode =
    params.responseLanguage && params.responseLanguage !== 'auto'
      ? params.responseLanguage
      : detectedLanguage;

  return {
    emotion,
    sentimentScore,
    urgencyScore,
    churnRisk,
    strategy,
    detectedLanguage,
    detectedLanguageLabel: params.matchLanguageLabel || autoDetected?.label || 'English',
    targetLanguage,
    inferredIntent: params.matchedIntent || null,
  };
}

const STRATEGY_PREFIXES: Record<BotLanguageCode, Partial<Record<ScenarioStrategy, string>>> = {
  en: {
    deescalate_empathy:
      'I completely understand how frustrating this feels, and I am prioritizing this for you right away.',
    fast_track_resolution: 'Got it — treating this as urgent for you right now.',
    guided_walkthrough: 'Happy to make this clear step by step:',
    value_anchoring: 'Here are our clear options starting completely free:',
    conversion_close: 'Wonderful — let us get that started for you right away!',
  },
  'hi-Latn': {
    deescalate_empathy:
      'Aapki pareshani bilkul samajh sakte hain — is dikkat ke liye maafi chahte hain. Hum turant madad kar rahe hain:',
    fast_track_resolution: 'Bilkul samjhe — aapka message turant priority par le rahe hain:',
    guided_walkthrough: 'Chaliye aasaan bhasha mein step-by-step samjhaate hain:',
    value_anchoring: 'Sabse best value option dekhein — aap bilkul free plan se start kar sakte hain:',
    conversion_close: 'Bahut badhiya! Hum abhi aapka kaam aage badha sakte hain:',
  },
  hi: {
    deescalate_empathy:
      'आपकी परेशानी के लिए हमें खेद है। हम इसे प्राथमिकता पर तुरंत हल कर रहे हैं:',
    fast_track_resolution: 'समझ गए — हम इसे अभी तुरंत प्राथमिकता से देख रहे हैं:',
    guided_walkthrough: 'आइए इसे सरल चरणों में समझते हैं:',
    value_anchoring: 'आप बिना किसी शुरुआती शुल्क के मुफ़्त प्लान से तुरंत शुरुआत कर सकते हैं:',
    conversion_close: 'बहुत बढ़िया! आइए तुरंत आगे बढ़ते हैं:',
  },
  es: {
    deescalate_empathy:
      'Lamentamos mucho la molestia y lo estamos atendiendo con máxima prioridad ahora mismo:',
    fast_track_resolution: 'Entendido — priorizamos tu solicitud de inmediato:',
    guided_walkthrough: 'Con gusto te lo explico paso a paso:',
    value_anchoring: 'Puedes comenzar gratis hoy mismo y escalar cuando lo necesites:',
    conversion_close: '¡Excelente! Podemos confirmarlo ahora mismo:',
  },
  fr: {
    deescalate_empathy:
      'Nous comprenons votre frustration et traitons votre demande en priorité immédiate :',
    fast_track_resolution: 'Bien reçu — nous accélérons le traitement pour vous tout de suite :',
    guided_walkthrough: 'Voici comment procéder simplement étape par étape :',
    value_anchoring: 'Vous pouvez démarrer gratuitement dès aujourd’hui sans engagement :',
    conversion_close: 'Parfait ! Finalisons cela ensemble immédiatement :',
  },
  ar: {
    deescalate_empathy: 'نتفهم انزعاجك تماماً ونعتذر عن ذلك، ونعمل على حل طلبك بأولوية قصوى الآن:',
    fast_track_resolution: 'تم الاستلام — نعالج طلبك بشكل عاجل وفوري الآن:',
    guided_walkthrough: 'يسعدنا توضيح الخطوات ببساطة:',
    value_anchoring: 'يمكنك البدء مجاناً فوراً واختيار الخطة المناسبة لنشاطك:',
    conversion_close: 'رائع! يمكننا إتمام الخطوة التالية الآن مباشرة:',
  },
  pt: {
    deescalate_empathy:
      'Entendemos sua frustração e estamos priorizando o atendimento agora mesmo:',
    fast_track_resolution: 'Recebido — tratando com prioridade imediata para você:',
    guided_walkthrough: 'Vamos deixar tudo claro passo a passo:',
    value_anchoring: 'Você pode começar grátis hoje mesmo com excelente custo-benefício:',
    conversion_close: 'Ótimo! Podemos seguir com sua solicitação agora:',
  },
  id: {
    deescalate_empathy:
      'Kami memahami ketidaknyamanan Anda dan langsung memprioritaskan bantuan untuk Anda:',
    fast_track_resolution: 'Siap — kami proses dengan prioritas cepat sekarang juga:',
    guided_walkthrough: 'Mari kami jelaskan langkah demi langkah dengan mudah:',
    value_anchoring: 'Anda bisa langsung mulai dari paket gratis sebelum upgrade kapan saja:',
    conversion_close: 'Bagus! Mari kita lanjutkan prosesnya sekarang:',
  },
};

function formatEntityAcknowledgment(
  entities: ExtractedEntities | undefined,
  lang: BotLanguageCode,
  existingReply = ''
): string {
  if (!entities) return '';
  const lowerReply = existingReply.toLowerCase();
  const acks: string[] = [];

  if (entities.orderId && !existingReply.toUpperCase().includes(entities.orderId)) {
    switch (lang) {
      case 'hi-Latn':
        acks.push(`Order #${entities.orderId} note kar liya hai.`);
        break;
      case 'hi':
        acks.push(`ऑर्डर #${entities.orderId} नोट कर लिया गया है।`);
        break;
      case 'es':
        acks.push(`Hemos registrado tu pedido #${entities.orderId}.`);
        break;
      case 'fr':
        acks.push(`Nous avons bien noté la commande #${entities.orderId}.`);
        break;
      case 'ar':
        acks.push(`تم تسجيل رقم الطلب #${entities.orderId}.`);
        break;
      case 'pt':
        acks.push(`Registramos o seu pedido #${entities.orderId}.`);
        break;
      case 'id':
        acks.push(`Pesanan #${entities.orderId} sudah kami catat.`);
        break;
      default:
        acks.push(`I have noted your Order #${entities.orderId}.`);
        break;
    }
  }

  if (entities.timePreference && !lowerReply.includes(entities.timePreference.toLowerCase())) {
    switch (lang) {
      case 'hi-Latn':
        acks.push(`Preferred time "${entities.timePreference}" note kar liya hai.`);
        break;
      case 'hi':
        acks.push(`आपका पसंदीदा समय "${entities.timePreference}" नोट कर लिया गया है।`);
        break;
      case 'es':
        acks.push(`Anotamos tu horario preferido (${entities.timePreference}).`);
        break;
      default:
        acks.push(`Noted your preferred time (${entities.timePreference}).`);
        break;
    }
  }

  const contact = entities.email || entities.phone;
  if (contact && !lowerReply.includes(contact.toLowerCase())) {
    switch (lang) {
      case 'hi-Latn':
        acks.push(`Follow-up ke liye ${contact} note kar liya hai.`);
        break;
      case 'hi':
        acks.push(`फॉलो-अप के लिए ${contact} नोट कर लिया गया है।`);
        break;
      case 'es':
        acks.push(`Guardamos ${contact} para darte seguimiento.`);
        break;
      default:
        acks.push(`We will follow up via ${contact}.`);
        break;
    }
  }

  return acks.join(' ');
}

const INTENT_QUERY_HINTS: Record<IntentKey, string> = {
  pricing: 'pricing',
  hours: 'hours',
  order_track: 'track',
  shipping: 'shipping',
  returns: 'returns',
  booking: 'appointment',
  location: 'address',
  human_agent: 'agent',
  discount: 'discount',
  payment: 'payment',
  review: 'review',
  greeting: 'hello',
  thanks: 'thanks',
};

function buildSingleIntentFallback(
  intent: IntentKey,
  targetLang: BotLanguageCode,
  businessMode: BusinessMode,
  entities?: ExtractedEntities
): string {
  const orderRef = entities?.orderId ? ` #${entities.orderId}` : '';
  const budgetRef = entities?.budgetMention ? ` (${entities.budgetMention})` : '';
  const contactRef = entities?.email || entities?.phone || '';

  if (intent === 'order_track') {
    if (targetLang === 'hi-Latn') {
      return orderRef
        ? `Hum aapke Order${orderRef} ka live status check kar rahe hain. Hamari team jald hi tracking update bhejegi.`
        : 'Kripya apna Order Number share karein taaki hum aapke order ka live status turant bhej sakein.';
    }
    if (targetLang === 'hi') {
      return orderRef
        ? `हम आपके ऑर्डर${orderRef} की लाइव स्थिति जांच रहे हैं और जल्द ही ट्रैकिंग अपडेट साझा करेंगे।`
        : 'कृपया अपना ऑर्डर नंबर साझा करें ताकि हम तुरंत आपके ऑर्डर की स्थिति बता सकें।';
    }
    if (targetLang === 'es') {
      return orderRef
        ? `Estamos revisando tu pedido${orderRef} para darte el estado actualizado.`
        : 'Por favor compártenos tu número de pedido para enviarte el seguimiento al instante.';
    }
    return orderRef
      ? `We are checking the live status of Order${orderRef} and will share your tracking update right away.`
      : 'Please share your Order ID (for example #ORD-1042) and we will check your delivery status right away.';
  }

  if (intent === 'shipping') {
    if (targetLang === 'hi-Latn') {
      return orderRef
        ? `Order${orderRef} ke delivery timeline aur courier details check kar rahe hain — kripya apna city/PIN code confirm karein.`
        : 'Delivery timeline aur shipping options aapke shehar aur PIN code par depend karte hain. Kripya apna city ya PIN code share karein.';
    }
    if (targetLang === 'es') {
      return `Con gusto te confirmamos el tiempo de envío${orderRef ? ` para tu pedido${orderRef}` : ''}. Compártenos tu ciudad o código postal.`;
    }
    return orderRef
      ? `We can confirm the shipping timeline for Order${orderRef}. Share your delivery city or ZIP code if you need an updated ETA.`
      : 'Shipping times depend on your destination and selected delivery option. Share your city or ZIP code and we will confirm the exact ETA.';
  }

  if (intent === 'returns') {
    if (targetLang === 'hi-Latn') {
      return orderRef
        ? `Hum Order${orderRef} ke return/exchange mein aapki madad kar sakte hain. Kripya reason aur item photo share karein.`
        : 'Return, refund, ya exchange request ke liye kripya apna Order ID aur reason share karein.';
    }
    if (targetLang === 'es') {
      return `Podemos ayudarte con tu devolución o cambio${orderRef}. Compártenos tu número de pedido y el motivo.`;
    }
    return orderRef
      ? `We are happy to help with a return or exchange for Order${orderRef}. Please let us know the reason so we can process it quickly.`
      : 'We can assist with a return, refund, or exchange right away. Please share your Order ID and a brief note on what went wrong.';
  }

  if (intent === 'hours') {
    if (targetLang === 'hi-Latn') {
      return 'Hamare operating hours jaanne ke liye aap kis din visit ya call karna chahte hain? Hum aapko exact availability confirm kar denge.';
    }
    if (targetLang === 'es') {
      return 'Dinos qué día prefieres visitarnos o contactarnos y te confirmamos el horario exacto de atención.';
    }
    return businessMode === 'booking' || businessMode === 'hospitality'
      ? 'Let us know which day you plan to visit and we will confirm our exact opening hours and desk availability for you.'
      : 'Share your preferred day or time zone and we will confirm exact team availability right away.';
  }

  if (intent === 'location') {
    if (targetLang === 'hi-Latn') {
      return 'Exact location aur directions share karne ke liye batayein aap kis area se aa rahe hain.';
    }
    if (targetLang === 'es') {
      return 'Dinos desde qué zona nos visitas para compartirte la dirección exacta e indicaciones.';
    }
    return 'Let us know which branch or neighborhood you are heading from and we will share directions right away.';
  }

  if (intent === 'pricing' || intent === 'discount') {
    if (targetLang === 'hi-Latn') {
      return `Hamare plans bilkul Free se shuru hote hain${budgetRef ? `, aur aapka budget${budgetRef} note kar liya hai` : ''}. Aap apni zaroorat ke hisaab se kabhi bhi upgrade kar sakte hain!`;
    }
    if (targetLang === 'es') {
      return `Contamos con opciones desde un plan gratuito para empezar hoy mismo${budgetRef}. Elige una opción abajo para ver detalles.`;
    }
    return budgetRef
      ? `We noted your target budget${budgetRef}. Our plans start completely free — let us know which features matter most and we will recommend the best fit.`
      : 'Our options start completely free so you can get started right away. Pick an option below or let us know what you need!';
  }

  if (intent === 'human_agent') {
    if (targetLang === 'hi-Latn') {
      return contactRef
        ? `Hum aapki request team specialist ko bhej rahe hain aur ${contactRef} par jald contact karenge.`
        : 'Hum aapki baat hamare team specialist se karwa rahe hain. Kripya apna naam aur sawal share karein.';
    }
    return contactRef
      ? `Connecting your request with a team specialist now — we will follow up with you at ${contactRef}${orderRef ? ` regarding Order${orderRef}` : ''}.`
      : 'Connecting you with a member of our team right now. Please share your name or order number so we can assist you faster.';
  }

  if (intent === 'payment') {
    const payOrder = entities?.orderId ? ` for Order #${entities.orderId}` : '';
    if (targetLang === 'hi-Latn') {
      return `Aap apne order${payOrder} ka payment UPI, QR code, online payment link, ya bank transfer ke zariye aasani se kar sakte hain. Apna pasandeeda payment option chunein.`;
    }
    if (targetLang === 'es') {
      return `Puedes completar tu pago${payOrder} con enlace de pago, transferencia o el método que prefieras.`;
    }
    return `You can complete your payment${payOrder} using your preferred payment method below (online link, UPI, QR code, or bank transfer).`;
  }

  if (intent === 'review') {
    const revOrder = entities?.orderId ? ` (#${entities.orderId})` : '';
    if (targetLang === 'hi-Latn') {
      return `Aapke feedback ke liye dil se shukriya${revOrder}! Aap 1 se 5 star rating ya apna anubhav yahan likh kar share kar sakte hain.`;
    }
    return `Thank you so much for sharing feedback on your order${revOrder}! Reply with a 1–5 star rating or tell us how everything went.`;
  }

  if (intent === 'booking') {
    const slotText = entities?.timePreference ? ` (${entities.timePreference})` : '';
    if (targetLang === 'hi-Latn') {
      return `Aapka slot${slotText} book karne ke liye taiyaar hain. Kripya apna naam aur pasand ka samay confirm karein.`;
    }
    return slotText
      ? `We would be happy to schedule your appointment for${slotText}. Please confirm your name or email to lock it in.`
      : 'We would be happy to schedule your appointment. Please share your preferred date and morning or afternoon slot.';
  }

  return '';
}

export function buildSmartContextualFallback(params: {
  incomingText: string;
  businessMode: BusinessMode;
  targetLang: BotLanguageCode;
  inferredIntent: IntentKey | null;
  entities?: ExtractedEntities;
  systemPrompt?: string;
  welcomeMessage?: string;
  keywordRules?: KeywordRule[];
  allIntents?: IntentKey[];
}): string {
  const { targetLang, inferredIntent, businessMode, entities } = params;

  const substantiveIntents = (
    params.allIntents && params.allIntents.length > 0
      ? params.allIntents
      : inferredIntent
        ? [inferredIntent]
        : []
  ).filter((i): i is IntentKey => i !== 'greeting' && i !== 'thanks');

  if (substantiveIntents.length === 0) {
    if (inferredIntent === 'greeting') {
      if (targetLang === 'hi-Latn') {
        return 'Namaste! Aapka swagat hai. Batayein aaj hum aapki kya madad kar sakte hain?';
      }
      if (targetLang === 'hi') {
        return 'नमस्ते! आपका स्वागत है। बताइए आज हम आपकी क्या सहायता कर सकते हैं?';
      }
      if (targetLang === 'es') {
        return '¡Hola! Bienvenido. ¿En qué podemos ayudarte hoy?';
      }
      if (targetLang === 'fr') {
        return 'Bonjour ! Comment puis-je vous aider aujourd’hui ?';
      }
      if (targetLang === 'ar') {
        return 'مرحباً بك! كيف يمكننا مساعدتك اليوم؟';
      }
      return 'Hello! Welcome — how can we help you today?';
    }

    if (inferredIntent === 'thanks') {
      if (targetLang === 'hi-Latn') {
        return 'Aapka bahut shukriya! Koi aur sawaal ho to kabhi bhi message karein.';
      }
      if (targetLang === 'hi') {
        return 'धन्यवाद! यदि कोई और प्रश्न हो तो कृपया बताएं।';
      }
      if (targetLang === 'es') {
        return '¡Con mucho gusto! Escríbenos si necesitas algo más.';
      }
      return 'You are very welcome! Let us know anytime if you need anything else.';
    }
  }

  // Ground answers in factual channel knowledge chunks first (meta persona instructions are automatically excluded).
  const knowledgeCorpus = [params.systemPrompt || '', params.welcomeMessage || '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');

  if (substantiveIntents.length <= 1 && knowledgeCorpus) {
    const chunkHit = rankContentChunksBySimilarity(params.incomingText, knowledgeCorpus, 0.75);
    if (chunkHit.matchedChunk) {
      return chunkHit.matchedChunk;
    }
  }

  if (substantiveIntents.length > 0) {
    const snippets: string[] = [];
    for (const intent of substantiveIntents.slice(0, 3)) {
      let resolved = '';
      if (knowledgeCorpus) {
        const intentQuery = substantiveIntents.length === 1 ? params.incomingText : INTENT_QUERY_HINTS[intent];
        const intentHit = rankContentChunksBySimilarity(intentQuery, knowledgeCorpus, 0.76, snippets);
        if (intentHit.matchedChunk && !snippets.includes(intentHit.matchedChunk)) {
          resolved = intentHit.matchedChunk;
        }
      }
      if (!resolved && params.keywordRules?.length) {
        const ruleHit = matchKeywordIntelligent(INTENT_QUERY_HINTS[intent], params.keywordRules);
        if (ruleHit.rule?.reply?.trim() && !snippets.includes(ruleHit.rule.reply.trim())) {
          resolved = ruleHit.rule.reply.trim();
        }
      }
      if (!resolved) {
        resolved = buildSingleIntentFallback(intent, targetLang, businessMode, entities);
      }
      if (resolved && !snippets.includes(resolved)) {
        snippets.push(resolved);
      }
    }
    if (snippets.length > 0) {
      return snippets.join('\n\n');
    }
  }

  if (businessMode === 'ecommerce') {
    return targetLang === 'hi-Latn'
      ? 'Aapke message ke liye shukriya! Aap order tracking, delivery time, ya return ke baare mein puch sakte hain.'
      : 'Thanks for reaching out to our store! You can check an order, ask about delivery, or request a return using the buttons below.';
  }
  if (businessMode === 'booking') {
    return targetLang === 'hi-Latn'
      ? 'Message karne ke liye dhanyavaad! Slot book karne ya location jaanne ke liye niche button chunein.'
      : 'Thanks for messaging us! Tap an option below to book an appointment, check opening hours, or reach our desk.';
  }

  if (businessMode === 'general') {
    return targetLang === 'hi-Latn'
      ? 'Arre nice message! Batao kya chal raha hai — normal baat karni ho, India/world GK poochni ho, latest Google News jaanni ho, ya OTT show suggest karoon?'
      : "Hey, thanks for messaging! Tell me what's on your mind — we can just chat, explore India or world facts, pull the latest Google News, or find a great OTT watch.";
  }

  return targetLang === 'hi-Latn'
    ? 'Aapke message ke liye shukriya! Hamari team aapki sahayata ke liye taiyaar hai — niche diye vikalp chunein ya apna sawaal likhein.'
    : 'Thanks for messaging us! We are here to help — choose one of the quick options below or reply with a few more details.';
}

export function auditAndPolishResponse(params: {
  draftReply: string;
  emotion: CustomerEmotion;
  strategy: ScenarioStrategy;
  targetLang: BotLanguageCode;
  entities?: ExtractedEntities;
  hasInteractiveButtons: boolean;
}): { replyText: string; qualityAssurance: ResponseQualityReport } {
  let clean = params.draftReply
    // Remove accidental internal bracket labels or debug tokens
    .replace(/\[AI Agent[^\]]*\]\s*/gi, '')
    .replace(/^AI Agent\s*\([^)]*\)\s*:\s*/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const checksPassed: string[] = [];
  let score = 78;

  if (clean.length >= 16) {
    score += 6;
    checksPassed.push('Clear & helpful response');
  }

  // Ensure entity acknowledgment when customer shared an Order ID, time preference, or contact
  const ack = formatEntityAcknowledgment(params.entities, params.targetLang, clean);
  if (ack) {
    clean = `${ack}\n\n${clean}`;
  }
  if (!params.entities?.orderId || clean.toUpperCase().includes(params.entities.orderId)) {
    score += 5;
    if (params.entities?.orderId) {
      checksPassed.push(`Included Order #${params.entities.orderId}`);
    }
  }

  if (params.emotion === 'frustrated' || params.emotion === 'urgent') {
    checksPassed.push('Calm priority tone applied');
    score += 5;
  } else {
    checksPassed.push('Friendly tone matched');
    score += 4;
  }

  if (params.hasInteractiveButtons) {
    checksPassed.push('Quick-reply buttons ready');
    score += 5;
  }

  if (clean.length <= 650) {
    checksPassed.push('Concise & easy to read');
    score += 2;
  }

  const finalScore = Math.min(99, Math.max(70, score));
  const grade: ResponseQualityReport['grade'] =
    finalScore >= 90 ? 'excellent' : finalScore >= 80 ? 'good' : 'needs_review';

  const summaryLabel =
    grade === 'excellent'
      ? 'Ready to delight customers'
      : grade === 'good'
        ? 'Clear & customer-friendly'
        : 'Needs more detail';

  return {
    replyText: clean,
    qualityAssurance: {
      score: finalScore,
      grade,
      summaryLabel,
      checksPassed,
    },
  };
}

const OPTION_INTENT_MAP: Record<string, IntentKey[]> = {
  'opt-track': ['order_track'],
  'opt-price': ['pricing', 'discount'],
  'opt-hours': ['hours'],
  'opt-loc': ['location', 'hours'],
  'opt-ship': ['shipping', 'returns'],
  'opt-return': ['returns'],
  'opt-book': ['booking'],
  'opt-agent': ['human_agent'],
};

function filterContextualOptions(
  options: InteractiveReplyOption[],
  inferredIntent?: IntentKey | null,
  matchedTrigger?: string | null
): InteractiveReplyOption[] {
  const triggerNorm = (matchedTrigger || '').trim().toLowerCase();
  const filtered = options.filter((opt) => {
    const optIntents = OPTION_INTENT_MAP[opt.id] || [];
    if (inferredIntent && optIntents.includes(inferredIntent)) return false;
    if (triggerNorm && opt.payload.toLowerCase().includes(triggerNorm)) return false;
    return true;
  });
  return filtered.length >= 2 ? filtered : options;
}

export function buildInteractiveOptions(params: {
  businessMode: BusinessMode;
  strategy: ScenarioStrategy;
  targetLang: BotLanguageCode;
  inferredIntent?: IntentKey | null;
  matchedTrigger?: string | null;
  rules?: KeywordRule[];
}): InteractiveReplyOption[] {
  const { businessMode, strategy, targetLang, inferredIntent, matchedTrigger } = params;

  // General mode is strictly human everyday conversation — never attach
  // business quick-options like View Pricing, Opening Hours, or Track Order.
  if (businessMode === 'general') {
    return [];
  }

  let baseOptions: InteractiveReplyOption[];

  if (targetLang === 'hi-Latn') {
    if (strategy === 'deescalate_empathy') {
      baseOptions = [
        { id: 'opt-agent', label: 'Team Member se Baat Karein', payload: 'agent se baat karni hai' },
        { id: 'opt-track', label: 'Order Status Check', payload: 'mera order kaha hai' },
        { id: 'opt-return', label: 'Refund / Return Help', payload: 'paise wapas return' },
      ];
    } else if (businessMode === 'ecommerce') {
      baseOptions = [
        { id: 'opt-track', label: 'Order Track Karein', payload: 'order track karna hai' },
        { id: 'opt-price', label: 'Rate / Pricing Dekhein', payload: 'kimat kya hai' },
        { id: 'opt-agent', label: 'Support se Baat Karein', payload: 'agent' },
      ];
    } else if (businessMode === 'booking') {
      baseOptions = [
        { id: 'opt-book', label: 'Slot Book Karein', payload: 'appointment book karna hai' },
        { id: 'opt-hours', label: 'Timing Aur Location', payload: 'kab khulta hai location' },
        { id: 'opt-agent', label: 'Call Request', payload: 'agent' },
      ];
    } else {
      baseOptions = [
        { id: 'opt-price', label: 'Plans aur Kimat', payload: 'kimat kya hai' },
        { id: 'opt-hours', label: 'Support Timing', payload: 'timing kya hai' },
        { id: 'opt-agent', label: 'Team se Baat', payload: 'agent' },
      ];
    }
    return filterContextualOptions(baseOptions, inferredIntent, matchedTrigger);
  }

  if (targetLang === 'hi') {
    baseOptions =
      strategy === 'deescalate_empathy'
        ? [
            { id: 'opt-agent', label: 'टीम से बात करें', payload: 'agent' },
            { id: 'opt-track', label: 'ऑर्डर स्थिति देखें', payload: 'track order' },
            { id: 'opt-return', label: 'रिफंड सहायता', payload: 'return' },
          ]
        : [
            { id: 'opt-price', label: 'कीमत और प्लान', payload: 'कीमत क्या है' },
            { id: 'opt-hours', label: 'खुलने का समय', payload: 'समय' },
            { id: 'opt-agent', label: 'सहायता टीम से जुड़ें', payload: 'मदद' },
          ];
    return filterContextualOptions(baseOptions, inferredIntent, matchedTrigger);
  }

  if (targetLang === 'es') {
    baseOptions =
      strategy === 'deescalate_empathy'
        ? [
            { id: 'opt-agent', label: 'Hablar con un Agente', payload: 'agente' },
            { id: 'opt-track', label: 'Rastrear Pedido', payload: 'rastreo pedido' },
            { id: 'opt-return', label: 'Devoluciones', payload: 'devolucion' },
          ]
        : [
            { id: 'opt-price', label: 'Ver Precios', payload: 'precio' },
            { id: 'opt-hours', label: 'Horarios', payload: 'horario' },
            { id: 'opt-agent', label: 'Hablar con Equipo', payload: 'agente' },
          ];
    return filterContextualOptions(baseOptions, inferredIntent, matchedTrigger);
  }

  if (targetLang === 'fr') {
    return filterContextualOptions(
      [
        { id: 'opt-price', label: 'Voir les Tarifs', payload: 'prix' },
        { id: 'opt-hours', label: 'Horaires', payload: 'horaire' },
        { id: 'opt-agent', label: 'Parler à un Conseiller', payload: 'aide' },
      ],
      inferredIntent,
      matchedTrigger
    );
  }

  if (targetLang === 'ar') {
    return filterContextualOptions(
      [
        { id: 'opt-price', label: 'عرض الأسعار', payload: 'كم السعر' },
        { id: 'opt-track', label: 'تتبع الطلب', payload: 'وين طلبي' },
        { id: 'opt-agent', label: 'التحدث مع موظف', payload: 'مساعدة' },
      ],
      inferredIntent,
      matchedTrigger
    );
  }

  if (targetLang === 'pt') {
    return filterContextualOptions(
      [
        { id: 'opt-price', label: 'Ver Preços', payload: 'preco' },
        { id: 'opt-track', label: 'Rastrear Pedido', payload: 'pedido' },
        { id: 'opt-agent', label: 'Falar com Atendente', payload: 'ajuda' },
      ],
      inferredIntent,
      matchedTrigger
    );
  }

  if (targetLang === 'id') {
    return filterContextualOptions(
      [
        { id: 'opt-price', label: 'Lihat Harga', payload: 'harga berapa' },
        { id: 'opt-track', label: 'Lacak Pesanan', payload: 'lacak pesanan' },
        { id: 'opt-agent', label: 'Hubungi Tim Kami', payload: 'bantuan' },
      ],
      inferredIntent,
      matchedTrigger
    );
  }

  if (strategy === 'deescalate_empathy') {
    baseOptions = [
      { id: 'opt-agent', label: 'Talk to a Specialist', payload: 'agent' },
      { id: 'opt-track', label: 'Check Order Status', payload: 'track' },
      { id: 'opt-return', label: 'Refund Policy', payload: 'return' },
    ];
  } else if (businessMode === 'ecommerce') {
    baseOptions = [
      { id: 'opt-track', label: 'Track Order', payload: 'track' },
      { id: 'opt-ship', label: 'Shipping & Returns', payload: 'shipping' },
      { id: 'opt-price', label: 'View Pricing', payload: 'pricing' },
      { id: 'opt-agent', label: 'Talk to Support', payload: 'agent' },
    ];
  } else if (businessMode === 'booking') {
    baseOptions = [
      { id: 'opt-book', label: 'Book a Time Slot', payload: 'book' },
      { id: 'opt-loc', label: 'Hours & Address', payload: 'location' },
      { id: 'opt-agent', label: 'Reschedule Help', payload: 'agent' },
    ];
  } else if (businessMode === 'sales') {
    baseOptions = [
      { id: 'opt-price', label: 'Compare Plans & Pricing', payload: 'pricing' },
      { id: 'opt-book', label: 'Book a Live Demo', payload: 'book' },
      { id: 'opt-agent', label: 'Talk to Sales', payload: 'agent' },
    ];
  } else {
    baseOptions = [
      { id: 'opt-price', label: 'View Pricing', payload: 'pricing' },
      { id: 'opt-hours', label: 'Opening Hours', payload: 'hours' },
      { id: 'opt-track', label: 'Track Order', payload: 'track' },
      { id: 'opt-agent', label: 'Talk to a Person', payload: 'agent' },
    ];
  }
  return filterContextualOptions(baseOptions, inferredIntent, matchedTrigger).slice(0, 3);
}

/**
 * Returns the complete bounded catalog of built-in quick-reply option payloads
 * across business modes and languages so signed WhatsApp button taps can be
 * verified strictly against an allowlist.
 */
export function getFallbackQuickOptionCatalog(): InteractiveReplyOption[] {
  const modes: BusinessMode[] = ['general', 'support', 'ecommerce', 'booking', 'sales', 'hospitality'];
  const langs: BotLanguageCode[] = ['en', 'hi-Latn', 'hi', 'es', 'fr', 'ar', 'pt', 'id'];
  const strategies: ScenarioStrategy[] = ['warm_assist', 'deescalate_empathy'];
  const seen = new Set<string>();
  const catalog: InteractiveReplyOption[] = [];
  for (const businessMode of modes) {
    for (const targetLang of langs) {
      for (const strategy of strategies) {
        const list = buildInteractiveOptions({
          businessMode,
          strategy,
          targetLang,
          inferredIntent: null,
        });
        for (const opt of list) {
          const key = opt.payload.trim().toLowerCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          catalog.push(opt);
        }
      }
    }
  }
  return catalog;
}

export function defaultWhatsAppReply(language: BotLanguageCode): string {
    const defaults: Record<string,string> = {
      en: 'Thanks for your message. Could you share a little more about what you need?',
      hi: 'आपके संदेश के लिए धन्यवाद। कृपया बताएं कि आपको किस बारे में मदद चाहिए।',
      'hi-Latn': 'Aapke message ke liye dhanyavaad. Batayein, aapko kis baare mein madad chahiye?',
      es: 'Gracias por tu mensaje. ¿Puedes contarme un poco más sobre lo que necesitas?',
      fr: 'Merci pour votre message. Pouvez-vous préciser votre demande ?',
      ar: 'شكرًا على رسالتك. هل يمكنك توضيح ما تحتاج إليه؟',
      pt: 'Obrigado pela mensagem. Pode explicar um pouco mais sobre o que precisa?',
      id: 'Terima kasih atas pesan Anda. Bisa jelaskan bantuan yang Anda perlukan?'
    };
    return defaults[language] || defaults.en;
}

export function composeAffectiveScenarioReply(params: {
  incomingText: string;
  baseReply: string;
  rules: KeywordRule[];
  businessMode?: BusinessMode;
  responseLanguage?: BotResponseLanguage;
  interactiveButtonsEnabled?: boolean;
  regionalCurrency?: SupportedCurrencyCode;
  systemPrompt?: string;
}): AdaptiveScenarioOutput {
  const businessMode = params.businessMode || 'support';
  const match = matchKeywordIntelligent(params.incomingText, params.rules);
  const affect = analyzeAffectAndBehavior({
    text: params.incomingText,
    businessMode,
    responseLanguage: params.responseLanguage || 'auto',
    matchedIntent: match.inferredIntent,
    matchLanguageCode: match.language.code,
    matchLanguageLabel: match.language.label,
  });

  let draftReply = params.baseReply.trim();

  // Merge secondary rule reply smoothly if customer asked two distinct questions at once
  if (
    match.secondaryRule &&
    match.secondaryRule.reply.trim() &&
    draftReply &&
    !draftReply.includes(match.secondaryRule.reply.trim())
  ) {
    draftReply = `${draftReply}\n\n${match.secondaryRule.reply.trim()}`;
  } else if (
    !match.secondaryRule &&
    params.systemPrompt &&
    match.allIntents.filter((i) => i !== 'greeting' && i !== 'thanks').length >= 2
  ) {
    // If no second keyword rule covered a multi-intent question, ground the second topic from channel systemPrompt facts only.
    const extraIntents = match.allIntents.filter((i) => i !== 'greeting' && i !== 'thanks').slice(1, 3);
    const seenChunks = [draftReply];
    for (const extraIntent of extraIntents) {
      const hintHit = rankContentChunksBySimilarity(
        INTENT_QUERY_HINTS[extraIntent],
        params.systemPrompt,
        0.78,
        seenChunks
      );
      if (hintHit.matchedChunk && !draftReply.includes(hintHit.matchedChunk)) {
        seenChunks.push(hintHit.matchedChunk);
        draftReply = `${draftReply}\n\n${hintHit.matchedChunk}`;
      }
    }
  }

  const prefix = STRATEGY_PREFIXES[affect.targetLanguage]?.[affect.strategy] || '';
  if (prefix && affect.strategy !== 'warm_assist' && draftReply && !draftReply.startsWith(prefix.slice(0, 18))) {
    draftReply = `${prefix}\n\n${draftReply}`;
  }

  if (params.regionalCurrency && params.regionalCurrency !== 'USD' && draftReply.includes('$29')) {
    const proLocal = formatUsdPriceInCurrency(29, params.regionalCurrency, affect.targetLanguage);
    const bizLocal = formatUsdPriceInCurrency(99, params.regionalCurrency, affect.targetLanguage);
    draftReply += `\n(${proLocal} Pro / ${bizLocal} Business in ${params.regionalCurrency})`;
  }

  const interactiveOptions =
    params.interactiveButtonsEnabled === false
      ? []
      : buildInteractiveOptions({
          businessMode,
          strategy: affect.strategy,
          targetLang: affect.targetLanguage,
          inferredIntent: match.inferredIntent,
          matchedTrigger: match.rule?.trigger || null,
          rules: params.rules,
        });

  const qa = auditAndPolishResponse({
    draftReply,
    emotion: affect.emotion,
    strategy: affect.strategy,
    targetLang: affect.targetLanguage,
    entities: match.entities,
    hasInteractiveButtons: interactiveOptions.length > 0,
  });

  return {
    replyText: qa.replyText,
    analysis: {
      ...affect,
      allIntents: match.allIntents,
      matchAlgorithm: match.algorithm,
      algorithmProfile: match.algorithmProfile,
      matchConfidence: match.confidence,
      matchedTrigger: match.rule?.trigger || null,
      matchEvidence: match.matchEvidence,
      entities: match.entities,
      qualityAssurance: qa.qualityAssurance,
    },
    interactiveOptions,
  };
}
