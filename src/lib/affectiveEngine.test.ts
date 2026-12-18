import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAffectAndBehavior,
  auditAndPolishResponse,
  buildSmartContextualFallback,
  composeAffectiveScenarioReply,
  getFriendlyEmotionLabel,
  getFriendlyMatcherLabel,
  getFriendlyStrategyLabel,
} from './affectiveEngine';
import type { KeywordRule } from './quotaRules';

const RULES: KeywordRule[] = [
  {
    id: 'r1',
    trigger: 'track',
    reply: 'Please share your Order ID to view live courier tracking.',
    matchType: 'contains',
  },
  {
    id: 'r2',
    trigger: 'pricing',
    reply: 'Starter is free; Pro is $29/mo and Business is $99/mo.',
    matchType: 'contains',
  },
  {
    id: 'r3',
    trigger: 'hours',
    reply: 'We are open Monday to Friday, 9am to 6pm.',
    matchType: 'contains',
  },
];

test('analyzeAffectAndBehavior classifies frustrated Hinglish and urgent queries accurately', () => {
  const frustratedHinglish = analyzeAffectAndBehavior({
    text: 'bhaiya mera order kaha hai bahut late ho gaya bakwas service!!',
    businessMode: 'ecommerce',
    matchLanguageCode: 'hi-Latn',
    matchLanguageLabel: 'Hinglish (Phonetic)',
    matchedIntent: 'order_track',
  });
  assert.equal(frustratedHinglish.emotion, 'frustrated');
  assert.equal(frustratedHinglish.churnRisk, 'high');
  assert.equal(frustratedHinglish.strategy, 'deescalate_empathy');
  assert.equal(frustratedHinglish.targetLanguage, 'hi-Latn');

  const negotiatingSales = analyzeAffectAndBehavior({
    text: 'too expensive can you give discount?',
    businessMode: 'sales',
    matchLanguageCode: 'en',
    matchedIntent: 'discount',
  });
  assert.equal(negotiatingSales.emotion, 'price_sensitive');
  assert.equal(negotiatingSales.strategy, 'value_anchoring');
});

test('composeAffectiveScenarioReply generates Hinglish empathy, interactive chips, entity acknowledgement, and QA report', () => {
  const result = composeAffectiveScenarioReply({
    incomingText: 'bhaiya kimat bahut mehenga hai discount milega?',
    baseReply: RULES[1].reply,
    rules: RULES,
    businessMode: 'sales',
    responseLanguage: 'auto',
    interactiveButtonsEnabled: true,
    regionalCurrency: 'INR',
  });

  assert.equal(result.analysis.detectedLanguage, 'hi-Latn');
  assert.equal(result.analysis.strategy, 'value_anchoring');
  assert.ok(result.replyText.includes('free tier') || result.replyText.includes('₹'));
  assert.ok(result.interactiveOptions.length >= 2);
  assert.ok(result.analysis.qualityAssurance);
  assert.ok((result.analysis.qualityAssurance?.score || 0) >= 85);

  // Order ID acknowledgement & multi-intent merge
  const orderCombined = composeAffectiveScenarioReply({
    incomingText: 'mera order #ORD-1042 track karo aur hours bhi batao',
    baseReply: RULES[0].reply,
    rules: RULES,
    businessMode: 'ecommerce',
    interactiveButtonsEnabled: true,
  });
  assert.equal(orderCombined.analysis.entities?.orderId, 'ORD-1042');
  assert.ok(orderCombined.replyText.includes('ORD-1042'));
  assert.ok(orderCombined.replyText.includes('Monday to Friday'));
});

test('auditAndPolishResponse strips robotic debug tags and buildSmartContextualFallback avoids jargon', () => {
  const polished = auditAndPolishResponse({
    draftReply: '[AI Agent (Support)] Here are your pricing details.',
    emotion: 'neutral',
    strategy: 'warm_assist',
    targetLang: 'en',
    entities: {
      orderId: 'ORD-7788',
      timePreference: null,
      email: null,
      phone: null,
      budgetMention: null,
    },
    hasInteractiveButtons: true,
  });
  assert.ok(!polished.replyText.includes('[AI Agent'));
  assert.ok(polished.replyText.includes('ORD-7788'));
  assert.ok(polished.qualityAssurance.score >= 88);

  const fallback = buildSmartContextualFallback({
    incomingText: 'mera order #ORD-991 kaha hai',
    businessMode: 'ecommerce',
    targetLang: 'hi-Latn',
    inferredIntent: 'order_track',
    entities: {
      orderId: 'ORD-991',
      timePreference: null,
      email: null,
      phone: null,
      budgetMention: null,
    },
  });
  assert.ok(!fallback.includes('AI Agent'));
  assert.ok(fallback.includes('ORD-991'));

  // Friendly labels are human-readable
  assert.equal(getFriendlyEmotionLabel('frustrated'), 'Needs Extra Care');
  assert.equal(getFriendlyStrategyLabel('deescalate_empathy'), 'Calm & Reassuring');
  assert.ok(getFriendlyMatcherLabel('phonetic_hinglish', 0.92).includes('Spoken / Phonetic Match'));
  assert.ok(getFriendlyMatcherLabel('ngram_dice', 0.95).includes('Smart Phrase & Word-Part Match'));

  // High-confidence chunked policy fallback (pure algorithmic response engine, no LLM)
  const chunkFaq = buildSmartContextualFallback({
    incomingText: 'do you cover hardware warrnty?',
    businessMode: 'ecommerce',
    targetLang: 'en',
    inferredIntent: null,
    systemPrompt:
      'Orders ship in 48 hours from our warehouse. Hardware warranty covers 12 months for all manufacturing defects.',
  });
  assert.ok(chunkFaq.includes('12 months'));
});

test('request-based fine-tuning answers multi-intent queries from channel knowledge, acknowledges contact entities, and filters redundant quick buttons', () => {
  // Multi-intent grounded in real business facts (while skipping persona instruction sentences)
  const multiReply = buildSmartContextualFallback({
    incomingText: 'when do you ship and what are your hours?',
    businessMode: 'ecommerce',
    targetLang: 'en',
    inferredIntent: 'shipping',
    allIntents: ['shipping', 'hours'],
    systemPrompt:
      'You are a friendly store bot. Orders ship within 24 hours via BlueDart. Store hours are Mon-Sat 10am-8pm.',
  });
  assert.ok(multiReply.includes('24 hours'));
  assert.ok(multiReply.includes('Mon-Sat 10am-8pm'));
  assert.ok(!multiReply.includes('You are a friendly store bot'));

  // Human-agent fallback confirms provided email & order ID directly instead of asking again
  const contactReply = buildSmartContextualFallback({
    incomingText: 'please have an agent contact jane@acme.com about #ORD-550',
    businessMode: 'support',
    targetLang: 'en',
    inferredIntent: 'human_agent',
    allIntents: ['human_agent'],
    entities: {
      orderId: 'ORD-550',
      timePreference: null,
      email: 'jane@acme.com',
      phone: null,
      budgetMention: null,
    },
  });
  assert.ok(contactReply.includes('jane@acme.com'));
  assert.ok(contactReply.includes('ORD-550'));

  // Quick-reply options omit the already-answered pricing topic
  const adaptedPricing = composeAffectiveScenarioReply({
    incomingText: 'what is your pricing?',
    baseReply: RULES[1].reply,
    rules: RULES,
    businessMode: 'sales',
    interactiveButtonsEnabled: true,
  });
  assert.ok(adaptedPricing.interactiveOptions.length >= 2);
  assert.ok(!adaptedPricing.interactiveOptions.some((o) => o.id === 'opt-price'));
});

