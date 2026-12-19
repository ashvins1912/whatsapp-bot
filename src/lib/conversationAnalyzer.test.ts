import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeConversationMessage,
  isEmojiOnlyMessage,
  isPunctuationOrSymbolOnly,
  isClosedStatementOrBackchannel,
  stripEmojisFromText,
} from './conversationAnalyzer';
import { matchConversationalIntent } from './conversationalAssistant';
import { buildInteractiveOptions } from './affectiveEngine';

test('emoji-only messages stay silent across single, repeated, ZWJ, skin-tone, flag, and emoji+punctuation forms', () => {
  const samples = ['👍', '😂😂😂', '🙏🏻', '👨‍👩‍👧', '🇮🇳', '❤️!!', '  🔥  👌  ', '💯...'];
  for (const text of samples) {
    assert.equal(isEmojiOnlyMessage(text), true, `expected emoji-only for ${JSON.stringify(text)}`);
    const result = analyzeConversationMessage({ text, businessMode: 'general' });
    assert.equal(result.shouldReply, false, `expected silence for ${JSON.stringify(text)}`);
    assert.equal(result.reason, 'EMOJI_ONLY');
    assert.equal(result.allowBusinessOptions, false);
    assert.equal(result.allowBusinessFallback, false);
    assert.equal(result.allowBusinessTools, false);
    assert.equal(matchConversationalIntent(text).moment, null, `expected null moment for ${JSON.stringify(text)}`);
  }
  assert.equal(stripEmojisFromText('Hello 👋 friend!'), 'Hello friend!');
});

test('punctuation-only messages stay silent', () => {
  for (const text of ['...', '???', '!!!', '---', '• • •']) {
    assert.equal(isPunctuationOrSymbolOnly(text), true, `expected punctuation-only for ${JSON.stringify(text)}`);
    const result = analyzeConversationMessage({ text, businessMode: 'general' });
    assert.equal(result.shouldReply, false);
    assert.equal(result.reason, 'PUNCTUATION_ONLY');
    assert.equal(matchConversationalIntent(text).moment, null);
  }
});

test('fillers, backchannels, and closed English/Hinglish acknowledgements stay silent without an open question', () => {
  const closedSamples = [
    'ok',
    'k',
    'noted',
    'got it',
    'achha',
    'thik hai',
    'haan',
    'lol',
    'done',
    'hmm',
    'oh',
    'ok thanks',
    'alright',
    'sab theek hai',
  ];
  for (const text of closedSamples) {
    assert.equal(
      isClosedStatementOrBackchannel(text),
      true,
      `expected closed statement for ${JSON.stringify(text)}`
    );
    const result = analyzeConversationMessage({
      text,
      businessMode: 'general',
      lastAssistantMessage: 'Hope that helps!',
    });
    assert.equal(result.shouldReply, false, `expected silence for ${JSON.stringify(text)}`);
    assert.equal(result.allowBusinessOptions, false);
    assert.equal(result.allowBusinessTools, false);
  }
});

test('post-closing follow-ups stay silent to avoid unnatural reply loops', () => {
  for (const text of ['thanks', 'ok', 'bye', 'shukriya']) {
    const result = analyzeConversationMessage({
      text,
      businessMode: 'general',
      lastAssistantMessage: 'Bye! Take care and have a great day.',
      socialMoment: text === 'bye' ? 'farewell' : text === 'thanks' || text === 'shukriya' ? 'gratitude' : null,
    });
    assert.equal(result.shouldReply, false, `expected post-close silence for ${JSON.stringify(text)}`);
    assert.equal(result.reason, 'CLOSING_FOLLOWUP');
  }
});

test('direct short answers to an open assistant question keep the conversation going', () => {
  const cases = [
    { text: 'yes', activeTopic: 'ott' },
    { text: 'Hindi', activeTopic: 'ott' },
    { text: 'thriller', activeTopic: 'ott' },
    { text: 'haan', activeTopic: 'chat' },
  ];
  for (const c of cases) {
    const result = analyzeConversationMessage({
      text: c.text,
      businessMode: 'general',
      activeTopic: c.activeTopic,
      lastAssistantMessage: 'Want something lighter or more thrilling?',
    });
    assert.equal(result.shouldReply, true, `expected reply for direct answer ${JSON.stringify(c.text)}`);
    assert.equal(result.reason, 'DIRECT_ANSWER_TO_QUESTION');
  }
});

test('genuine conversational, knowledge, news, OTT, and emotion messages get replied to', () => {
  const inputs = [
    { text: 'Happy birthday!', socialMoment: 'birthday_wish', socialConfidence: 0.95 },
    { text: 'Rajasthan capital?', hasGkMatch: true },
    { text: 'Latest India news', hasNewsIntent: true },
    { text: "I'm bored, suggest a show", hasOttIntent: true },
    { text: 'Feeling stressed today' },
  ];
  for (const inp of inputs) {
    const result = analyzeConversationMessage({ ...inp, businessMode: 'general' });
    assert.equal(result.shouldReply, true, `expected reply for ${JSON.stringify(inp.text)}`);
    assert.equal(result.allowBusinessOptions, false);
    assert.equal(result.allowBusinessFallback, false);
    assert.equal(result.allowBusinessTools, false);
  }
});

test('general mode strictly blocks business options, fallback, and tools even on pricing/order keywords', () => {
  for (const text of ['pricing', 'track order', 'opening hours', 'View Pricing']) {
    const result = analyzeConversationMessage({
      text,
      businessMode: 'general',
      hasMatchedBusinessRule: true,
    });
    assert.equal(result.allowBusinessOptions, false);
    assert.equal(result.allowBusinessFallback, false);
    assert.equal(result.allowBusinessTools, false);
  }

  const langs = ['en', 'hi-Latn', 'hi', 'es', 'fr', 'ar', 'pt', 'id'] as const;
  for (const targetLang of langs) {
    const options = buildInteractiveOptions({
      businessMode: 'general',
      strategy: 'warm_assist',
      targetLang,
      inferredIntent: 'pricing',
    });
    assert.deepEqual(options, [], `expected zero business options in general mode for ${targetLang}`);
  }
});

test('business mode still allows business tools and options on substantive business queries', () => {
  const result = analyzeConversationMessage({
    text: 'Can you share your pricing plans?',
    businessMode: 'support',
  });
  assert.equal(result.shouldReply, true);
  assert.equal(result.hasBusinessSignal, true);
  assert.equal(result.allowBusinessOptions, true);
  assert.equal(result.allowBusinessFallback, true);
  assert.equal(result.allowBusinessTools, true);
});

test('Pass 0 hard suppression yields to owner reply or auto-reply pause in both General and Business modes', () => {
  const ownerGeneral = analyzeConversationMessage({
    text: 'Can you share latest India news?',
    businessMode: 'general',
    ownerAlreadyReplied: true,
  });
  assert.equal(ownerGeneral.shouldReply, false);
  assert.equal(ownerGeneral.reason, 'USER_RESPONDED_TAKEOVER');

  const pausedBusiness = analyzeConversationMessage({
    text: 'What is the price of iPhone?',
    businessMode: 'support',
    autoReplyPaused: true,
  });
  assert.equal(pausedBusiness.shouldReply, false);
  assert.equal(pausedBusiness.reason, 'AUTO_REPLY_PAUSED');

  const chatPaused = analyzeConversationMessage({
    text: 'Hello are you open?',
    businessMode: 'support',
    chatPaused: true,
  });
  assert.equal(chatPaused.shouldReply, false);
  assert.equal(chatPaused.reason, 'CHAT_PAUSED');
  assert.ok(chatPaused.grounding);
});

test('Devanagari acknowledgements stay silent while Devanagari questions trigger replies', () => {
  for (const closed of ['ठीक है', 'हाँ जी', 'शुक्रिया', 'धन्यवाद', 'बाय']) {
    const res = analyzeConversationMessage({
      text: closed,
      businessMode: 'general',
      lastAssistantMessage: 'आशा है यह मददगार रहा!',
    });
    assert.equal(res.shouldReply, false, `expected silence for ${closed}`);
    assert.ok(res.grounding, 'expected grounding report on early return');
  }

  for (const q of ['राजस्थान की राजधानी क्या है', 'आज मौसम कैसा है बताओ']) {
    const res = analyzeConversationMessage({ text: q, businessMode: 'general' });
    assert.equal(res.shouldReply, true, `expected reply for ${q}`);
    assert.equal(res.speechAct, 'question');
    assert.ok(typeof res.calibratedConfidence === 'number' && res.calibratedConfidence > 0);
  }
});

test('negated business and emotion cues do not trigger false business tools or emotion gates', () => {
  const negatedBiz = analyzeConversationMessage({
    text: 'no order issue, just saying good evening',
    businessMode: 'support',
  });
  assert.equal(negatedBiz.hasBusinessSignal, false);
  assert.equal(negatedBiz.allowBusinessTools, false);

  const negatedEmotion = analyzeConversationMessage({
    text: 'not stressed anymore',
    businessMode: 'general',
  });
  assert.notEqual(negatedEmotion.speechAct, 'emotion_share');
});

test('graphResponsivenessWeight shifts open-conversation threshold safely within bounds without weakening hard silence gates', () => {
  const highEngage = analyzeConversationMessage({
    text: 'Thinking about weekend plans maybe movies',
    businessMode: 'general',
    graphResponsivenessWeight: 0.95,
  });
  const restrained = analyzeConversationMessage({
    text: 'Thinking about weekend plans maybe movies',
    businessMode: 'general',
    graphResponsivenessWeight: 0.25,
  });
  assert.ok(typeof highEngage.adaptiveThreshold === 'number');
  assert.ok(typeof restrained.adaptiveThreshold === 'number');
  assert.ok(highEngage.adaptiveThreshold < restrained.adaptiveThreshold);
  assert.ok(highEngage.adaptiveThreshold >= 0.38 && restrained.adaptiveThreshold <= 0.54);

  // Hard emoji silence gate must stay silent even at max responsiveness
  const emoji = analyzeConversationMessage({
    text: '👍🔥',
    businessMode: 'general',
    graphResponsivenessWeight: 1.0,
  });
  assert.equal(emoji.shouldReply, false);
  assert.equal(emoji.reason, 'EMOJI_ONLY');
  assert.ok(emoji.grounding);
});


