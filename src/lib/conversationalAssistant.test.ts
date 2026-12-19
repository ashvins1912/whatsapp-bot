import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ASSISTANT_PERSONA,
  buildConversationalQuickReplies,
  buildConversationalSystemInstruction,
  buildHumanConversationalReply,
  canonicalizeConversationalText,
  classifyConversationalMoment,
  computeHinglishScore,
  detectConversationalLanguage,
  isConversationalOverrideForRule,
  isReplyTooSimilar,
  matchConversationalIntent,
  normalizeReplyFingerprint,
  pickNonRepeatingVariation,
  replyJaccardSimilarity,
  sanitizePersonaConfig,
} from './conversationalAssistant';
import { BUSINESS_MODE_META, isValidBusinessMode } from './affectiveEngine';
import { redactChannelConfig } from './channelMeta';

test('classifyConversationalMoment detects greetings, wishes, gratitude, wellbeing, farewell, and identity', () => {
  assert.equal(classifyConversationalMoment('Hi'), 'greeting');
  assert.equal(classifyConversationalMoment('hello there!'), 'greeting');
  assert.equal(classifyConversationalMoment('Namaste ji'), 'greeting');
  assert.equal(classifyConversationalMoment('Happy birthday!'), 'birthday_wish');
  assert.equal(classifyConversationalMoment('hi happy bday dear'), 'birthday_wish');
  assert.equal(classifyConversationalMoment('Janamdin mubarak bhai'), 'birthday_wish');
  assert.equal(classifyConversationalMoment('Congratulations on the launch!'), 'celebration_wish');
  assert.equal(classifyConversationalMoment('Happy Diwali!'), 'celebration_wish');
  assert.equal(classifyConversationalMoment('Thank you so much'), 'gratitude');
  assert.equal(classifyConversationalMoment('bahut shukriya'), 'gratitude');
  assert.equal(classifyConversationalMoment('How are you?'), 'wellbeing');
  assert.equal(classifyConversationalMoment('kaise ho?'), 'wellbeing');
  assert.equal(classifyConversationalMoment('Bye, take care!'), 'farewell');
  assert.equal(classifyConversationalMoment('Who are you?'), 'identity');
  assert.equal(classifyConversationalMoment('You are so sweet!'), 'compliment');
  assert.equal(classifyConversationalMoment('Tell me something fun today'), 'open_chat');
});

test('canonicalizeConversationalText expands Hinglish/English WhatsApp shorthand and collapses elongation', () => {
  assert.equal(canonicalizeConversationalText('Hiiiiii'), 'hi');
  assert.equal(canonicalizeConversationalText('hbd bhai'), 'happy birthday bhai');
  assert.equal(canonicalizeConversationalText('thnx yr'), 'thanks yaar');
  assert.equal(canonicalizeConversationalText('hw r u'), 'how are you');
  assert.equal(canonicalizeConversationalText('sb thik h?'), 'sab theek hai');
  assert.equal(canonicalizeConversationalText('nmste'), 'namaste');
});

test('matchConversationalIntent handles typos, phonetic Hinglish, SMS shorthand, and Devanagari', () => {
  const bdayTypo = matchConversationalIntent('hapy brithday bhai');
  assert.equal(bdayTypo.moment, 'birthday_wish');
  assert.equal(bdayTypo.language, 'hi-Latn');
  assert.ok(bdayTypo.confidence >= 0.85);

  const bdayShort = matchConversationalIntent('hbd yaar!');
  assert.equal(bdayShort.moment, 'birthday_wish');
  assert.equal(bdayShort.language, 'hi-Latn');

  const hiElongated = matchConversationalIntent('hiiiiiii');
  assert.equal(hiElongated.moment, 'greeting');

  const gudMrng = matchConversationalIntent('gud mroning');
  assert.equal(gudMrng.moment, 'greeting');
  assert.ok(gudMrng.confidence >= 0.74);

  const thxShort = matchConversationalIntent('shukrya bhai');
  assert.equal(thxShort.moment, 'gratitude');
  assert.equal(thxShort.language, 'hi-Latn');

  const congratz = matchConversationalIntent('congrtz bro');
  assert.equal(congratz.moment, 'celebration_wish');

  const wellbeing = matchConversationalIntent('sb thik h?');
  assert.equal(wellbeing.moment, 'wellbeing');
  assert.equal(wellbeing.language, 'hi-Latn');

  const devanagari = matchConversationalIntent('जन्मदिन मुबारक हो');
  assert.equal(devanagari.moment, 'birthday_wish');
  assert.equal(devanagari.language, 'hi');

  const byeShort = matchConversationalIntent('byeee tc gn');
  assert.equal(byeShort.moment, 'farewell');
});

test('computeHinglishScore detects code-switched Hinglish accurately', () => {
  assert.ok(computeHinglishScore('hi bhai happy birthday yaar') >= 0.34);
  assert.ok(computeHinglishScore('kya haal hai') >= 0.5);
  assert.equal(computeHinglishScore('Happy birthday dear friend'), 0);
});

test('classifyConversationalMoment yields null for transactional business queries', () => {
  assert.equal(classifyConversationalMoment('What is the price of Pro plan?'), null);
  assert.equal(classifyConversationalMoment('Track my order #ORD-1042'), null);
  assert.equal(classifyConversationalMoment('Send UPI QR code please'), null);
  assert.equal(classifyConversationalMoment('Hi, what are your opening hours?'), null);
});

test('detectConversationalLanguage recognizes English, Hinglish, Hindi Devanagari, and Spanish', () => {
  assert.equal(detectConversationalLanguage('Happy birthday!'), 'en');
  assert.equal(detectConversationalLanguage('Namaste, kaise ho aap?'), 'hi-Latn');
  assert.equal(detectConversationalLanguage('जन्मदिन मुबारक हो'), 'hi');
  assert.equal(detectConversationalLanguage('¡Hola, gracias!'), 'es');
});

test('buildHumanConversationalReply never repeats across 6 consecutive greetings', () => {
  const recent: string[] = [];
  for (let i = 0; i < 6; i++) {
    const res = buildHumanConversationalReply({
      text: 'Hi',
      recentReplies: recent,
      persona: { assistantName: 'Ashvin', tone: 'warm_friendly', emojiStyle: 'light' },
    });
    assert.equal(res.moment, 'greeting');
    assert.ok(res.reply.length > 10);
    for (const prev of recent) {
      assert.notEqual(
        normalizeReplyFingerprint(res.reply),
        normalizeReplyFingerprint(prev),
        `Greeting reply #${i + 1} repeated a previous reply`
      );
    }
    recent.push(res.reply);
  }
});

test('buildHumanConversationalReply never repeats across 6 consecutive birthday wishes', () => {
  const recent: string[] = [];
  for (let i = 0; i < 6; i++) {
    const res = buildHumanConversationalReply({
      text: 'Happy birthday!',
      recentReplies: recent,
      persona: { assistantName: 'Ashvin', tone: 'warm_friendly', emojiStyle: 'light' },
    });
    assert.equal(res.moment, 'birthday_wish');
    assert.match(res.reply.toLowerCase(), /thank|appreciate|sweet|wish|grateful/);
    for (const prev of recent) {
      assert.notEqual(
        normalizeReplyFingerprint(res.reply),
        normalizeReplyFingerprint(prev),
        `Birthday reply #${i + 1} repeated a previous reply`
      );
    }
    recent.push(res.reply);
  }
});

test('buildHumanConversationalReply supports Hinglish non-repeating birthday wishes', () => {
  const recent: string[] = [];
  for (let i = 0; i < 5; i++) {
    const res = buildHumanConversationalReply({
      text: 'Janamdin mubarak bhai!',
      recentReplies: recent,
    });
    assert.equal(res.language, 'hi-Latn');
    assert.equal(res.moment, 'birthday_wish');
    assert.ok(!recent.includes(res.reply));
    recent.push(res.reply);
  }
});

test('buildConversationalQuickReplies omits buttons on heartfelt/closing moments and keeps them for greetings', () => {
  for (const quietMoment of [
    'birthday_wish',
    'celebration_wish',
    'gratitude',
    'farewell',
    'compliment',
    'wellbeing',
    'open_chat',
  ] as const) {
    assert.deepEqual(
      buildConversationalQuickReplies({
        moment: quietMoment,
        language: 'hi-Latn',
        lastUserText: 'Happy birthday bhai!',
      }),
      [],
      `Expected no quick replies for ${quietMoment}`
    );
    assert.deepEqual(
      buildConversationalQuickReplies({
        moment: quietMoment,
        language: 'en',
        lastUserText: 'Thank you so much!',
      }),
      [],
      `Expected no quick replies for English ${quietMoment}`
    );
  }

  const hiChips = buildConversationalQuickReplies({
    moment: 'greeting',
    language: 'hi-Latn',
    lastUserText: 'Namaste!',
  });
  assert.equal(hiChips.length, 3);

  const enChips = buildConversationalQuickReplies({
    moment: 'greeting',
    language: 'en',
    lastUserText: 'Hi',
  });
  assert.equal(enChips.length, 3);
  assert.ok(enChips.every((c) => c.text.toLowerCase() !== 'hi'));
});

test('emojiStyle=none strips all emojis cleanly', () => {
  const res = buildHumanConversationalReply({
    text: 'Happy birthday!',
    persona: { assistantName: 'Aria', tone: 'professional_warm', emojiStyle: 'none' },
  });
  assert.equal(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(res.reply), false);
});

test('isReplyTooSimilar blocks exact, near-duplicate, and identical 3-word consecutive openers', () => {
  const recent = ['Hi there! Thank you so much for your message today.'];
  assert.equal(isReplyTooSimilar('hi there thank you so much for your message today', recent), true);
  assert.equal(isReplyTooSimilar('Hi there! Thank you so much for your message today 😊', recent), true);
  assert.equal(isReplyTooSimilar('Hi there thank goodness you arrived!', recent), true);
  assert.equal(
    isReplyTooSimilar('Hey! Really glad you dropped by — how is everything going?', recent),
    false
  );
  assert.ok(replyJaccardSimilarity('alpha beta gamma delta', 'alpha beta gamma delta') === 1);
  assert.equal(pickNonRepeatingVariation(['A', 'B', 'C'], ['A', 'B']), 'C');
});

test('isConversationalOverrideForRule overrides static hi/birthday rules but preserves business rules', () => {
  const hiRule = { id: '1', trigger: 'hi', reply: 'Thanks for messaging.', matchType: 'exact' as const };
  const bdayRule = { id: '2', trigger: 'happy birthday', reply: 'Thanks!', matchType: 'contains' as const };
  const priceRule = { id: '3', trigger: 'pricing', reply: 'Plans start at $29', matchType: 'contains' as const };

  assert.equal(isConversationalOverrideForRule(hiRule, 'hi', 'greeting'), true);
  assert.equal(isConversationalOverrideForRule(bdayRule, 'hapy bday bhai', 'birthday_wish'), true);
  assert.equal(isConversationalOverrideForRule(priceRule, 'what is pricing?', null), false);
  assert.equal(isConversationalOverrideForRule(hiRule, 'hi what is your price?', 'greeting'), false);
});

test('sanitizePersonaConfig and buildConversationalSystemInstruction enforce safe bounds and anti-repetition', () => {
  const persona = sanitizePersonaConfig({
    assistantName: '   Aarav   ',
    tone: 'casual_human',
    emojiStyle: 'expressive',
    customInstructions: 'Keep replies warm and brief.',
  });
  assert.equal(persona.assistantName, 'Aarav');
  assert.equal(persona.tone, 'casual_human');
  assert.equal(persona.emojiStyle, 'expressive');

  const prompt = buildConversationalSystemInstruction({
    persona,
    languageDirective: 'Respond in clear, natural English.',
    moment: 'birthday_wish',
    recentReplies: ['Thank you so much for the lovely birthday wish!'],
  });
  assert.match(prompt, /Aarav/);
  assert.match(prompt, /ANTI-REPETITION RULE/);
  assert.match(prompt, /Thank you so much for the lovely birthday wish!/);
});

test('default assistant is Ashvin and channel defaults include General business mode with assistant enabled', () => {
  assert.equal(DEFAULT_ASSISTANT_PERSONA.assistantName, 'Ashvin');
  assert.equal(sanitizePersonaConfig({}).assistantName, 'Ashvin');
  assert.equal(isValidBusinessMode('general'), true);
  assert.equal(BUSINESS_MODE_META.general.label, 'General');

  const summary = redactChannelConfig({});
  assert.equal(summary.business_mode, 'general');
  assert.equal(summary.assistant_enabled, true);
  assert.equal(summary.assistant_name, 'Ashvin');
  assert.equal(summary.assistant_tone, 'warm_friendly');
});
