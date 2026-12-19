import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditReplyGrounding,
  calibrateDecisionConfidence,
  computeParaphraseSimilarity,
  hasNegatedCue,
  selectRelevantTurns,
} from './contextComposer';
import { isReplyTooSimilar } from './conversationalAssistant';

test('selectRelevantTurns prioritizes topically relevant older turns plus guaranteed recent turns in chronological order', () => {
  const base = 1_000_000;
  const turns = [
    { role: 'user' as const, text: 'I love Malayalam thriller movies on SonyLIV', ts: base },
    { role: 'assistant' as const, text: 'Noted! Malayalam thrillers on SonyLIV are awesome.', ts: base + 1000 },
    { role: 'user' as const, text: 'What is the capital of Brazil?', ts: base + 2000 },
    { role: 'assistant' as const, text: 'Brasilia is the capital of Brazil.', ts: base + 3000 },
    { role: 'user' as const, text: 'Tell me about cricket history', ts: base + 4000 },
    { role: 'assistant' as const, text: 'Cricket started in England centuries ago.', ts: base + 5000 },
    { role: 'user' as const, text: 'Random weather talk about rain today', ts: base + 6000 },
    { role: 'assistant' as const, text: 'Rain makes evenings cozy!', ts: base + 7000 },
    { role: 'user' as const, text: 'Cool, thanks for chatting', ts: base + 8000 },
    { role: 'assistant' as const, text: 'Anytime!', ts: base + 9000 },
  ];

  const selected = selectRelevantTurns(turns, 'Suggest another Malayalam thriller on SonyLIV', {
    maxTurns: 6,
    maxChars: 1200,
    guaranteedRecent: 4,
  });

  assert.equal(selected.length, 6);
  // Oldest matching Malayalam thriller turn must be pulled in
  assert.ok(selected.some((t) => t.text.includes('Malayalam thriller')));
  // Latest turn must be preserved at the end
  assert.equal(selected[selected.length - 1].text, 'Anytime!');
  // Chronological ordering preserved
  for (let i = 1; i < selected.length; i++) {
    assert.ok(selected[i].ts >= selected[i - 1].ts);
  }
});

test('selectRelevantTurns respects character budget without dropping all context', () => {
  const turns = Array.from({ length: 10 }, (_, idx) => ({
    role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    text: `Turn ${idx} ${'x'.repeat(200)}`,
    ts: 1000 + idx * 100,
  }));

  const selected = selectRelevantTurns(turns, 'Turn 0', {
    maxTurns: 8,
    maxChars: 500,
    guaranteedRecent: 2,
  });

  const totalChars = selected.reduce((sum, t) => sum + t.text.length, 0);
  assert.ok(selected.length >= 1 && selected.length <= 3);
  assert.ok(totalChars <= 500);
});

test('hasNegatedCue detects English and Hinglish negation windows accurately', () => {
  const orderRe = /\b(order|issue|refund)\b/i;
  assert.equal(hasNegatedCue('no order issue, just saying hi', orderRe), true);
  assert.equal(hasNegatedCue('order nahi chahiye abhi', orderRe), true);
  assert.equal(hasNegatedCue('I have an order issue right now', orderRe), false);
  assert.equal(hasNegatedCue('not a refund query, I want to place an order', orderRe), false);

  const emotionRe = /\b(stressed|worried|sad)\b/i;
  assert.equal(hasNegatedCue('not stressed anymore, feeling great!', emotionRe), true);
  assert.equal(hasNegatedCue('really stressed about exams today', emotionRe), false);
});

test('auditReplyGrounding removes fabricated URLs and flags unverified prices under strict mode', () => {
  const verified = 'Official page: https://news.google.com/rss/articles/abc123. Plan price is ₹499.';
  const candidate =
    'Read more at https://news.google.com/rss/articles/abc123 or visit https://fake-made-up.example/deal for ₹499 (normally ₹9999).';

  const audit = auditReplyGrounding(candidate, {
    verifiedSourceText: verified,
    strictPriceCheck: true,
  });

  assert.equal(audit.flagged, true);
  assert.deepEqual(audit.unverifiedUrlsRemoved, ['https://fake-made-up.example/deal']);
  assert.equal(audit.unverifiedPriceCount, 1);
  assert.ok(audit.safeText.includes('https://news.google.com/rss/articles/abc123'));
  assert.ok(!audit.safeText.includes('fake-made-up.example'));
  assert.ok(audit.score < 0.96);
});

test('computeParaphraseSimilarity catches light paraphrases and integrates with isReplyTooSimilar', () => {
  const a = 'Hope you have a really wonderful evening ahead and enjoy relaxing with tea!';
  const b = 'Hope you have a wonderful evening ahead and enjoy relaxing with some tea!';
  const sim = computeParaphraseSimilarity(a, b);
  assert.ok(sim >= 0.72, `expected high paraphrase similarity, got ${sim}`);
  assert.equal(isReplyTooSimilar(b, [a]), true);

  const unrelated = 'Jaipur is the capital city of Rajasthan, famous for its pink heritage forts.';
  assert.ok(computeParaphraseSimilarity(a, unrelated) < 0.3);
  assert.equal(isReplyTooSimilar(unrelated, [a]), false);
});

test('calibrateDecisionConfidence fuses signals deterministically within [0, 1]', () => {
  const high = calibrateDecisionConfidence({
    analyzerScore: 0.92,
    groundingScore: 0.95,
    matchConfidence: 0.94,
    graphResponsivenessWeight: 0.9,
  });
  const low = calibrateDecisionConfidence({
    analyzerScore: 0.35,
    groundingScore: 0.45,
    matchConfidence: 0.4,
    graphResponsivenessWeight: 0.4,
  });
  assert.ok(high > low);
  assert.ok(high <= 1 && low >= 0);
});
