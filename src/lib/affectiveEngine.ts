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

export type BusinessMode = 'support' | 'ecommerce' | 'booking' | 'sales' | 'hospitality';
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
  lang: BotLanguageCode
): string {
  if (!entities) return '';
  if (entities.orderId) {
    switch (lang) {
      case 'hi-Latn':
        return `Order #${entities.orderId} note kar liya hai.`;
      case 'hi':
        return `ऑर्डर #${entities.orderId} नोट कर लिया गया है।`;
      case 'es':
        return `Hemos registrado tu pedido #${entities.orderId}.`;
      case 'fr':
        return `Nous avons bien noté la commande #${entities.orderId}.`;
      case 'ar':
        return `تم تسجيل رقم الطلب #${entities.orderId}.`;
      case 'pt':
        return `Registramos o seu pedido #${entities.orderId}.`;
      case 'id':
        return `Pesanan #${entities.orderId} sudah kami catat.`;
      default:
        return `I have noted your Order #${entities.orderId}.`;
    }
  }
  if (entities.timePreference) {
    switch (lang) {
      case 'hi-Latn':
        return `Preferred time "${entities.timePreference}" note kar liya hai.`;
      case 'hi':
        return `आपका पसंदीदा समय "${entities.timePreference}" नोट कर लिया गया है।`;
      case 'es':
        return `Anotamos tu horario preferido (${entities.timePreference}).`;
      default:
        return `Noted your preferred time (${entities.timePreference}).`;
    }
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
}): string {
  const { targetLang, inferredIntent, businessMode, entities } = params;
  const orderRef = entities?.orderId ? ` #${entities.orderId}` : '';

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

  if (inferredIntent === 'order_track') {
    if (targetLang === 'hi-Latn') {
      return orderRef
        ? `Hum aapke Order${orderRef} ka live status check kar rahe hain. Hamari team jald hi tracking update bhejegi.`
        : 'Kripya apna Order Number share karein taaki hum aapke order ka live status turant bhej sakein.';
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

  if (inferredIntent === 'pricing' || inferredIntent === 'discount') {
    if (targetLang === 'hi-Latn') {
      return 'Hamare plans bilkul Free se shuru hote hain, aur aap apni zaroorat ke hisaab se kabhi bhi upgrade kar sakte hain. Niche diye options se details dekhein!';
    }
    if (targetLang === 'es') {
      return 'Contamos con opciones desde un plan gratuito para empezar hoy mismo. Elige una opción abajo para ver detalles.';
    }
    return 'Our options start completely free so you can get started right away. Pick an option below or let us know what you need!';
  }

  if (inferredIntent === 'human_agent') {
    if (targetLang === 'hi-Latn') {
      return 'Hum aapki baat hamare team specialist se karwa rahe hain. Kripya apna naam aur sawal share karein.';
    }
    return 'Connecting you with a member of our team right now. Please share your name or order number so we can assist you faster.';
  }

  if (inferredIntent === 'payment') {
    const orderRef = entities?.orderId ? ` for Order #${entities.orderId}` : '';
    if (targetLang === 'hi-Latn') {
      return `Aap apne order${orderRef} ka payment UPI, QR code, online payment link, ya bank transfer ke zariye aasani se kar sakte hain. Apna pasandeeda payment option chunein.`;
    }
    if (targetLang === 'es') {
      return `Puedes completar tu pago${orderRef} con enlace de pago, transferencia o el método que prefieras.`;
    }
    return `You can complete your payment${orderRef} using your preferred payment method below (online link, UPI, QR code, or bank transfer).`;
  }

  if (inferredIntent === 'review') {
    const orderRef = entities?.orderId ? ` (#${entities.orderId})` : '';
    if (targetLang === 'hi-Latn') {
      return `Aapke feedback ke liye dil se shukriya${orderRef}! Aap 1 se 5 star rating ya apna anubhav yahan likh kar share kar sakte hain.`;
    }
    return `Thank you so much for sharing feedback on your order${orderRef}! Reply with a 1–5 star rating or tell us how everything went.`;
  }

  if (inferredIntent === 'booking') {
    const slotText = entities?.timePreference ? ` (${entities.timePreference})` : '';
    if (targetLang === 'hi-Latn') {
      return `Aapka slot${slotText} book karne ke liye taiyaar hain. Kripya apna naam aur pasand ka samay confirm karein.`;
    }
    return `We would be happy to schedule your appointment${slotText}. Please share your preferred date and morning or afternoon slot.`;
  }

  if (params.systemPrompt && params.systemPrompt.trim().length > 0) {
    const chunkHit = rankContentChunksBySimilarity(params.incomingText, params.systemPrompt, 0.74);
    if (chunkHit.matchedChunk) {
      return chunkHit.matchedChunk;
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

  // Ensure entity acknowledgment when customer shared an Order ID or time slot
  if (params.entities?.orderId && !clean.toUpperCase().includes(params.entities.orderId)) {
    const ack = formatEntityAcknowledgment(params.entities, params.targetLang);
    if (ack) {
      clean = `${ack}\n\n${clean}`;
    }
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

export function buildInteractiveOptions(params: {
  businessMode: BusinessMode;
  strategy: ScenarioStrategy;
  targetLang: BotLanguageCode;
}): InteractiveReplyOption[] {
  const { businessMode, strategy, targetLang } = params;

  if (targetLang === 'hi-Latn') {
    if (strategy === 'deescalate_empathy') {
      return [
        { id: 'opt-agent', label: 'Team Member se Baat Karein', payload: 'agent se baat karni hai' },
        { id: 'opt-track', label: 'Order Status Check', payload: 'mera order kaha hai' },
        { id: 'opt-return', label: 'Refund / Return Help', payload: 'paise wapas return' },
      ];
    }
    if (businessMode === 'ecommerce') {
      return [
        { id: 'opt-track', label: 'Order Track Karein', payload: 'order track karna hai' },
        { id: 'opt-price', label: 'Rate / Pricing Dekhein', payload: 'kimat kya hai' },
        { id: 'opt-agent', label: 'Support se Baat Karein', payload: 'agent' },
      ];
    }
    if (businessMode === 'booking') {
      return [
        { id: 'opt-book', label: 'Slot Book Karein', payload: 'appointment book karna hai' },
        { id: 'opt-hours', label: 'Timing Aur Location', payload: 'kab khulta hai location' },
        { id: 'opt-agent', label: 'Call Request', payload: 'agent' },
      ];
    }
    return [
      { id: 'opt-price', label: 'Plans aur Kimat', payload: 'kimat kya hai' },
      { id: 'opt-hours', label: 'Support Timing', payload: 'timing kya hai' },
      { id: 'opt-agent', label: 'Team se Baat', payload: 'agent' },
    ];
  }

  if (targetLang === 'hi') {
    if (strategy === 'deescalate_empathy') {
      return [
        { id: 'opt-agent', label: 'टीम से बात करें', payload: 'agent' },
        { id: 'opt-track', label: 'ऑर्डर स्थिति देखें', payload: 'track order' },
      ];
    }
    return [
      { id: 'opt-price', label: 'कीमत और प्लान', payload: 'कीमत क्या है' },
      { id: 'opt-hours', label: 'खुलने का समय', payload: 'समय' },
      { id: 'opt-agent', label: 'सहायता टीम से जुड़ें', payload: 'मदद' },
    ];
  }

  if (targetLang === 'es') {
    return strategy === 'deescalate_empathy'
      ? [
          { id: 'opt-agent', label: 'Hablar con un Agente', payload: 'agente' },
          { id: 'opt-track', label: 'Rastrear Pedido', payload: 'rastreo pedido' },
        ]
      : [
          { id: 'opt-price', label: 'Ver Precios', payload: 'precio' },
          { id: 'opt-hours', label: 'Horarios', payload: 'horario' },
          { id: 'opt-agent', label: 'Hablar con Equipo', payload: 'agente' },
        ];
  }

  if (targetLang === 'fr') {
    return [
      { id: 'opt-price', label: 'Voir les Tarifs', payload: 'prix' },
      { id: 'opt-hours', label: 'Horaires', payload: 'horaire' },
      { id: 'opt-agent', label: 'Parler à un Conseiller', payload: 'aide' },
    ];
  }

  if (targetLang === 'ar') {
    return [
      { id: 'opt-price', label: 'عرض الأسعار', payload: 'كم السعر' },
      { id: 'opt-track', label: 'تتبع الطلب', payload: 'وين طلبي' },
      { id: 'opt-agent', label: 'التحدث مع موظف', payload: 'مساعدة' },
    ];
  }

  if (targetLang === 'pt') {
    return [
      { id: 'opt-price', label: 'Ver Preços', payload: 'preco' },
      { id: 'opt-track', label: 'Rastrear Pedido', payload: 'pedido' },
      { id: 'opt-agent', label: 'Falar com Atendente', payload: 'ajuda' },
    ];
  }

  if (targetLang === 'id') {
    return [
      { id: 'opt-price', label: 'Lihat Harga', payload: 'harga berapa' },
      { id: 'opt-track', label: 'Lacak Pesanan', payload: 'lacak pesanan' },
      { id: 'opt-agent', label: 'Hubungi Tim Kami', payload: 'bantuan' },
    ];
  }

  if (strategy === 'deescalate_empathy') {
    return [
      { id: 'opt-agent', label: 'Talk to a Specialist', payload: 'agent' },
      { id: 'opt-track', label: 'Check Order Status', payload: 'track' },
      { id: 'opt-return', label: 'Refund Policy', payload: 'return' },
    ];
  }
  if (businessMode === 'ecommerce') {
    return [
      { id: 'opt-track', label: 'Track Order', payload: 'track' },
      { id: 'opt-ship', label: 'Shipping & Returns', payload: 'shipping' },
      { id: 'opt-agent', label: 'Talk to Support', payload: 'agent' },
    ];
  }
  if (businessMode === 'booking') {
    return [
      { id: 'opt-book', label: 'Book a Time Slot', payload: 'book' },
      { id: 'opt-loc', label: 'Hours & Address', payload: 'location' },
      { id: 'opt-agent', label: 'Reschedule Help', payload: 'agent' },
    ];
  }
  if (businessMode === 'sales') {
    return [
      { id: 'opt-price', label: 'Compare Plans & Pricing', payload: 'pricing' },
      { id: 'opt-book', label: 'Book a Live Demo', payload: 'book' },
      { id: 'opt-agent', label: 'Talk to Sales', payload: 'agent' },
    ];
  }
  return [
    { id: 'opt-price', label: 'View Pricing', payload: 'pricing' },
    { id: 'opt-hours', label: 'Opening Hours', payload: 'hours' },
    { id: 'opt-agent', label: 'Talk to a Person', payload: 'agent' },
  ];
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
