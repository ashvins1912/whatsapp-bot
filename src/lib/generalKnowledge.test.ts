import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INDIAN_STATES_AND_UTS,
  detectNewsIntent,
  matchGeneralKnowledge,
} from './generalKnowledge';
import {
  buildGoogleNewsRssUrl,
  formatGoogleNewsReply,
  parseGoogleNewsRss,
} from '../../server/services/googleNews';
import {
  preserveGoogleNewsLinks,
  presentWhatsAppReply,
} from '../../server/services/replyPresentation';
import { buildConversationalSystemInstruction } from './conversationalAssistant';
import { buildSmartContextualFallback } from './affectiveEngine';

test('INDIAN_STATES_AND_UTS covers all 28 states and 8 union territories', () => {
  const states = INDIAN_STATES_AND_UTS.filter((s) => s.type === 'state');
  const uts = INDIAN_STATES_AND_UTS.filter((s) => s.type === 'ut');
  assert.equal(states.length, 28);
  assert.equal(uts.length, 8);
});

test('matchGeneralKnowledge answers India, state capitals, Hinglish, and international questions', () => {
  const rj = matchGeneralKnowledge('Rajasthan ki capital kya hai?');
  assert.ok(rj);
  assert.equal(rj.language, 'hi-Latn');
  assert.match(rj.reply, /Jaipur/);

  const tn = matchGeneralKnowledge('What is the capital of Tamil Nadu?');
  assert.ok(tn);
  assert.equal(tn.language, 'en');
  assert.match(tn.reply, /Chennai/);

  const up = matchGeneralKnowledge('UP capital?');
  assert.ok(up);
  assert.match(up.reply, /Lucknow/);

  const kerala = matchGeneralKnowledge('Tell me about Kerala');
  assert.ok(kerala);
  assert.match(kerala.reply, /Thiruvananthapuram/);

  const count = matchGeneralKnowledge('How many states in India?');
  assert.ok(count);
  assert.match(count.reply, /28 states and 8 union territories/);

  const symbols = matchGeneralKnowledge('India national symbols');
  assert.ok(symbols);
  assert.match(symbols.reply, /Bengal Tiger/);
  assert.match(symbols.reply, /Peacock/);

  const japan = matchGeneralKnowledge('Capital of Japan?');
  assert.ok(japan);
  assert.match(japan.reply, /Tokyo/);

  const businessQuery = matchGeneralKnowledge('What is the price of Pro plan?');
  assert.equal(businessQuery, null);
});

test('detectNewsIntent detects India, World, topic, and Hinglish news requests without matching business orders', () => {
  assert.deepEqual(detectNewsIntent('Latest India news'), {
    isNews: true,
    query: 'India news',
    scope: 'india',
  });
  assert.deepEqual(detectNewsIntent('World news today'), {
    isNews: true,
    query: 'World news',
    scope: 'world',
  });
  assert.deepEqual(detectNewsIntent('Share latest news on ISRO'), {
    isNews: true,
    query: 'ISRO',
    scope: 'topic',
  });
  assert.equal(detectNewsIntent('aaj ki khabar batao').isNews, true);
  assert.equal(detectNewsIntent('track order #ORD-1042').isNews, false);
  assert.equal(detectNewsIntent('pricing update?').isNews, false);
});

test('parseGoogleNewsRss safely extracts verified Google News links only and ignores unsafe URLs', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss><channel>
      <item>
        <title>ISRO announces new mission timeline - The Hindu</title>
        <link>https://news.google.com/rss/articles/CBMiTest123?oc=5</link>
        <source>The Hindu</source>
        <pubDate>Fri, 18 Dec 2026 10:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Untrusted link item - BadSite</title>
        <link>https://evil.invalid/phish</link>
        <source>BadSite</source>
      </item>
    </channel></rss>`;

  const parsed = parseGoogleNewsRss(sampleXml, 3);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'ISRO announces new mission timeline');
  assert.equal(parsed[0].source, 'The Hindu');
  assert.match(parsed[0].link, /^https:\/\/news\.google\.com\//);
  assert.match(buildGoogleNewsRssUrl('ISRO', 'topic'), /^https:\/\/news\.google\.com\/rss\/search\?q=ISRO/);

  const formatted = formatGoogleNewsReply(parsed, { query: 'ISRO', scope: 'topic', language: 'en' });
  assert.match(formatted, /ISRO announces new mission timeline/);
  assert.match(formatted, /https:\/\/news\.google\.com\/rss\/articles\/CBMiTest123/);

  const emptyFormatted = formatGoogleNewsReply([], { query: 'India news', scope: 'india', language: 'en' });
  assert.match(emptyFormatted, /https:\/\/news\.google\.com\/search\?/);
});

test('preserveGoogleNewsLinks retains only Google News URLs and General mode excludes business context', () => {
  const mixed =
    'Read this story:\nhttps://news.google.com/rss/articles/ABC123\nIgnore https://evil.invalid/x and https://wa.me/123';
  const cleaned = preserveGoogleNewsLinks(mixed);
  assert.match(cleaned, /https:\/\/news\.google\.com\/rss\/articles\/ABC123/);
  assert.doesNotMatch(cleaned, /evil\.invalid/);
  assert.doesNotMatch(cleaned, /wa\.me/);

  const presented = presentWhatsAppReply({
    text: mixed,
    rules: [],
    scope: { device: 'd1', sender: 's1', key: 'k1' },
    enabled: false,
    choices: false,
    allowNewsLinks: true,
    native: true,
  });
  assert.match(presented.body, /https:\/\/news\.google\.com\/rss\/articles\/ABC123/);
  assert.equal(presented.buttons.length, 0);

  const instruction = buildConversationalSystemInstruction({
    persona: { assistantName: 'Ashvin' },
    languageDirective: 'Respond in natural English.',
    isGeneralMode: true,
    businessContext: 'SECRET STORE PRICING $99/mo',
    welcomeMessage: 'Buy from our shop today!',
  });
  assert.doesNotMatch(instruction, /SECRET STORE PRICING/);
  assert.doesNotMatch(instruction, /Buy from our shop/);
  assert.match(instruction, /GENERAL CONVERSATION MODE/);

  const fallback = buildSmartContextualFallback({
    incomingText: 'random hello chat',
    businessMode: 'general',
    targetLang: 'en',
    inferredIntent: null,
    entities: {
      orderId: null,
      email: null,
      phone: null,
      timePreference: null,
      budgetMention: null,
    },
    systemPrompt: '',
  });
  assert.doesNotMatch(fallback, /quick options|pricing|order|booking/i);
});
