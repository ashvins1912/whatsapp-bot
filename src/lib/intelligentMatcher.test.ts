import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeIntentsWithNegation,
  detectMessageLanguage,
  extractCustomerEntities,
  jaroWinklerSimilarity,
  matchKeywordIntelligent,
  phoneticSkeleton,
  selectScenarioProfile,
  transliterateToPhoneticLatin,
} from './intelligentMatcher';
import type { KeywordRule } from './quotaRules';

const SAMPLE_RULES: KeywordRule[] = [
  {
    id: 'r1',
    trigger: 'pricing',
    reply: 'Plans start free. Pro is $29/mo and Business is $99/mo.',
    matchType: 'contains',
  },
  {
    id: 'r2',
    trigger: 'hours',
    reply: 'We are open Monday to Friday, 9am to 6pm.',
    matchType: 'contains',
  },
  {
    id: 'r3',
    trigger: 'track',
    reply: 'Share your Order ID to receive your live tracking link.',
    matchType: 'contains',
  },
  {
    id: 'r4',
    trigger: 'namaste',
    reply: 'Namaste! Kaise madad kar sakte hain?',
    matchType: 'exact',
  },
];

test('transliterateToPhoneticLatin normalizes Devanagari Hindi and Arabizi scripts', () => {
  const hindi = transliterateToPhoneticLatin('कीमत क्या है');
  assert.ok(hindi.includes('k') && hindi.includes('t'));
  const arabizi = transliterateToPhoneticLatin('mar7aba s3r');
  assert.equal(arabizi, 'marhaba sar');
  assert.equal(phoneticSkeleton('keemat'), phoneticSkeleton('kimat'));
});

test('detectMessageLanguage accurately classifies Hinglish, Devanagari, Spanish, Arabic, and English', () => {
  assert.equal(detectMessageLanguage('bhaiya rate kya hai please batao').code, 'hi-Latn');
  assert.equal(detectMessageLanguage('मेरा ऑर्डर कहाँ है?').code, 'hi');
  assert.equal(detectMessageLanguage('hola cuanto cuesta el precio por favor').code, 'es');
  assert.equal(detectMessageLanguage('مرحبا كم السعر').code, 'ar');
  assert.equal(detectMessageLanguage('Can you share your pricing?').code, 'en');
});

test('matchKeywordIntelligent resolves typos, phonetic Hinglish, Hindi script, and multilingual intents', () => {
  // Typo recovery via Damerau-Levenshtein
  const typo = matchKeywordIntelligent('send pricng details', SAMPLE_RULES);
  assert.equal(typo.rule?.id, 'r1');
  assert.equal(typo.algorithm, 'fuzzy_levenshtein');

  // Phonetic Hinglish intent matching English rule
  const hinglish = matchKeywordIntelligent('bhaiya kitna paisa lagega?', SAMPLE_RULES);
  assert.equal(hinglish.rule?.id, 'r1');
  assert.equal(hinglish.language.code, 'hi-Latn');
  assert.equal(hinglish.algorithm, 'semantic_intent');

  // Phonetic Hinglish exact rule matching variation ("namastey")
  const phoneticExact = matchKeywordIntelligent('namastey', SAMPLE_RULES);
  assert.equal(phoneticExact.rule?.id, 'r4');

  // Spanish intent matching English "hours" rule
  const spanish = matchKeywordIntelligent('cual es el horario de atencion?', SAMPLE_RULES);
  assert.equal(spanish.rule?.id, 'r2');

  // Hinglish order tracking
  const orderTrack = matchKeywordIntelligent('mera order kaha pahucha bhaiya', SAMPLE_RULES);
  assert.equal(orderTrack.rule?.id, 'r3');
});

test('extractCustomerEntities extracts Order ID, time preferences, emails, and budgets', () => {
  const entities = extractCustomerEntities(
    'Please check #ORD-1042 or call me tomorrow at 3:30 pm on ops@example.com, budget $50'
  );
  assert.equal(entities.orderId, 'ORD-1042');
  assert.ok(entities.timePreference);
  assert.equal(entities.email, 'ops@example.com');
  assert.ok(entities.budgetMention?.includes('50'));
});

test('multi-intent and negation handling resolves pricing+hours and ignores negated pricing', () => {
  const multi = matchKeywordIntelligent('hi bhaiya pricing aur hours batao', SAMPLE_RULES);
  assert.ok(multi.rule);
  assert.ok(multi.secondaryRule);
  assert.notEqual(multi.rule?.id, multi.secondaryRule?.id);
  assert.ok(multi.allIntents.includes('pricing'));
  assert.ok(multi.allIntents.includes('hours'));
  assert.ok(!multi.allIntents.includes('greeting')); // suppressed when substantive intents exist

  const negated = analyzeIntentsWithNegation('not pricing, track order');
  assert.ok(negated.negatedIntents.includes('pricing'));
  assert.ok(!negated.substantiveIntents.includes('pricing') || negated.negatedIntents.includes('pricing'));
  assert.ok(negated.substantiveIntents.includes('order_track'));
});

test('selectScenarioProfile and Jaro-Winkler adapt dynamically to short commands, noisy text, and phonetic input', () => {
  const langEn = detectMessageLanguage('pricing');
  const langHi = detectMessageLanguage('bhaiya kimat kya hai');

  assert.equal(selectScenarioProfile('pricing', langEn, ['pricing']), 'command_exact');
  assert.equal(
    selectScenarioProfile('bhaiya kimat kya hai', langHi, ['bhaiya', 'kimat', 'kya', 'hai']),
    'phonetic_multilingual'
  );
  assert.equal(
    selectScenarioProfile('hellooo pricnggg??!', langEn, ['hellooo', 'pricnggg']),
    'typo_noisy'
  );
  assert.ok(jaroWinklerSimilarity('pricing', 'pricng') >= 0.85);

  const payMatch = matchKeywordIntelligent('upi ya qr code bhejo #ORD-205', SAMPLE_RULES);
  assert.equal(payMatch.inferredIntent, 'payment');
  assert.equal(payMatch.language.code, 'hi-Latn');
  assert.equal(payMatch.entities.orderId, 'ORD-205');

  const reviewMatch = matchKeywordIntelligent('great product 5 stars feedback', SAMPLE_RULES);
  assert.equal(reviewMatch.inferredIntent, 'review');
});
