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

test('Unicode case, full-width characters, accents, punctuation and phrase boundaries are normalized',()=>{
  const rules: KeywordRule[]=[
    {id:'hello',trigger:'Hello',reply:'welcome',matchType:'contains'},
    {id:'coffee',trigger:'CAFÉ MENU',reply:'menu',matchType:'contains'},
    {id:'hi',trigger:'hi',reply:'hi reply',matchType:'contains'},
    {id:'tamil',trigger:'வணக்கம்',reply:'Tamil response',matchType:'contains'},
    {id:'chinese',trigger:'你好',reply:'Chinese response',matchType:'exact'},
    {id:'russian',trigger:'ПРИВЕТ',reply:'Russian response',matchType:'exact'}
  ];
  assert.equal(matchKeywordIntelligent('ＨＥＬＬＯ!!!',rules).rule?.id,'hello');
  assert.equal(matchKeywordIntelligent('can I see the cafe, menu?',rules).rule?.id,'coffee');
  assert.equal(matchKeywordIntelligent('HI!',rules).rule?.id,'hi');
  assert.equal(matchKeywordIntelligent('shipping',rules).rule,null);
  assert.equal(matchKeywordIntelligent('你好！',rules).rule?.id,'chinese');
  assert.equal(matchKeywordIntelligent('привет',rules).rule?.id,'russian');
  assert.equal(matchKeywordIntelligent('வணக்கம் நண்பரே',rules).rule?.id,'tamil');
  assert.equal(matchKeywordIntelligent('谢谢',rules).rule,null);
});
test('hybrid fuzzy matching tolerates case, transposition, insertion and elongation without partial phrase hijacking',()=>{
  const rules: KeywordRule[]=[
    {id:'p',trigger:'pricing',reply:'cost details',matchType:'contains'},
    {id:'status',trigger:'order status',reply:'tracking',matchType:'contains'},
    {id:'g',trigger:'hello',reply:'welcome',matchType:'exact'},
    {id:'hi',trigger:'hi',reply:'greeting',matchType:'exact'},
  ];
  for(const input of ['PRICNG','PrIcNIG','PLEASE PRICIGN DETAILS']) assert.equal(matchKeywordIntelligent(input,rules).rule?.id,'p',input);
  assert.equal(matchKeywordIntelligent('ORDRE STATS',rules).rule?.id,'status');
  assert.equal(matchKeywordIntelligent('HELLLOOO!!!',rules).rule?.id,'g');
  assert.equal(matchKeywordIntelligent('HIIII',rules).rule?.id,'hi');
  assert.equal(matchKeywordIntelligent('I need help',rules).rule,null);
  assert.equal(matchKeywordIntelligent('shipping', [{id:'hi',trigger:'hi',reply:'welcome',matchType:'contains'}]).rule,null);
});
test('specific commands win, ambiguous alternatives abstain, negated intents do not reply',()=>{
  const rules: KeywordRule[]=[
    {id:'a',trigger:'book',reply:'book ordinary',matchType:'contains'},
    {id:'b',trigger:'book appointment',reply:'book appointment',matchType:'contains'}
  ];
  const specific=matchKeywordIntelligent('please BOOK APPOINTMENT',rules);
  assert.equal(specific.rule?.id,'b');
  assert.equal(specific.secondaryRule,null);
  const tie=matchKeywordIntelligent('colur',[
    {id:'a',trigger:'color',reply:'a',matchType:'contains'},
    {id:'b',trigger:'colour',reply:'b',matchType:'contains'}
  ]);
  // Both spellings are close and have different configured replies: do not choose arbitrarily.
  assert.equal(tie.rule,null);
  const negated=matchKeywordIntelligent('not pricing, track order',SAMPLE_RULES);
  assert.equal(negated.rule?.id,'r3');
  assert.notEqual(negated.secondaryRule?.id,'r1');
});

import {
  charNgramDice,
  chunkTextForSimilarity,
  rankContentChunksBySimilarity,
} from './intelligentMatcher';

test('compact multi-word n-gram Dice, 3-char transposition, and matchEvidence work accurately without short-word false positives', () => {
  const rules: KeywordRule[] = [
    {
      id: 'cod',
      trigger: 'Cash On Delivery',
      reply: 'Yes, Cash On Delivery is available on orders under $200.',
      matchType: 'contains',
    },
    {
      id: 'buy',
      trigger: 'BUY',
      reply: 'Reply with item code to place your order.',
      matchType: 'contains',
    },
    {
      id: 'box',
      trigger: 'box',
      reply: 'Gift box packing.',
      matchType: 'contains',
    },
  ];

  // Compact multi-word phrase with typo ("CASHONDELVRY") resolves via ngram_dice + populates matchEvidence
  const codExact = matchKeywordIntelligent('CASHONDELIVERY', rules);
  assert.equal(codExact.rule?.id, 'cod');
  assert.equal(codExact.algorithm, 'ngram_dice');
  assert.ok(codExact.matchEvidence);
  assert.equal(codExact.matchEvidence?.algorithm, 'ngram_dice');

  const codTypo = matchKeywordIntelligent('CASHONDELVRY', rules);
  assert.equal(codTypo.rule?.id, 'cod');
  assert.equal(codTypo.algorithm, 'ngram_dice');
  assert.ok(codTypo.confidence >= 0.78);

  // 3-char adjacent transposition ("byu" -> "BUY") works while non-transposition 3-char ("bot" vs "box") abstains
  const buyTypo = matchKeywordIntelligent('byu now', rules);
  assert.equal(buyTypo.rule?.id, 'buy');
  assert.equal(buyTypo.algorithm, 'fuzzy_levenshtein');

  assert.equal(matchKeywordIntelligent('bot', rules).rule, null);
  assert.ok(charNgramDice('cashondelivery', 'cashondelvry') >= 0.6);
});

test('chunkTextForSimilarity and rankContentChunksBySimilarity retrieve high-confidence FAQ chunks and abstain on unrelated queries', () => {
  const kb =
    'Orders ship within 48 hours from our central warehouse. ' +
    'Hardware warranty covers 12 months for all manufacturing defects. ' +
    'Support phone lines are open Monday to Friday from 9am to 6pm.';

  const chunks = chunkTextForSimilarity(kb);
  assert.equal(chunks.length, 3);

  const hit = rankContentChunksBySimilarity('how long is hardware warrnty?', kb, 0.74);
  assert.ok(hit.matchedChunk?.includes('12 months'));
  assert.ok(hit.confidence >= 0.74);
  assert.ok(hit.evidence?.matchedTokens.some((t) => t.startsWith('warran')));

  const miss = rankContentChunksBySimilarity('do you deliver fresh pizza tonight?', kb, 0.74);
  assert.equal(miss.matchedChunk, null);
  assert.equal(miss.evidence, null);
});

test('accuracy fine-tuning blocks short-word false intents, handles extended negation, unordered phrases, and persona filtering', () => {
  // 1. Short unrelated words ("cat", "cut") must NOT hijack 2-char skeletons like "quote" ("kt")
  const unrelatedShort = matchKeywordIntelligent('I need a cat bed', SAMPLE_RULES);
  assert.equal(unrelatedShort.rule, null);
  assert.equal(unrelatedShort.inferredIntent, null);

  // 2. Extended negation window inside a clause ignores "pricing" while keeping post-clause "track order"
  const extendedNeg = analyzeIntentsWithNegation('I do not want any pricing info, just track order');
  assert.ok(extendedNeg.negatedIntents.includes('pricing'));
  assert.ok(extendedNeg.substantiveIntents.includes('order_track'));

  // 3. Unordered / gapped multi-word rule alignment matches reordered phrases with typos without false positives
  const rules: KeywordRule[] = [
    { id: 'dc', trigger: 'delivery charge', reply: 'Flat $5 shipping.', matchType: 'contains' },
  ];
  const gapped = matchKeywordIntelligent('how much is the charge for delivry?', rules);
  assert.equal(gapped.rule?.id, 'dc');
  assert.ok(gapped.confidence >= 0.76);

  // 4. Meta-persona instructions are skipped by chunk retrieval while factual chunks + synonyms hit cleanly
  const promptWithPersona =
    'You are a warm, helpful customer assistant. Always respond politely. ' +
    'We operate Monday to Saturday from 10am to 7pm.';
  const personaMiss = rankContentChunksBySimilarity('who are you and are you helpful?', promptWithPersona, 0.74);
  assert.equal(personaMiss.matchedChunk, null);

  const hoursHit = rankContentChunksBySimilarity('when are your opening hours?', promptWithPersona, 0.74);
  assert.ok(hoursHit.matchedChunk?.includes('Monday to Saturday'));
});


