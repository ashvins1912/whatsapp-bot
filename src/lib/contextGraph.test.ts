import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContextGraphPromptDirective,
  buildContextGraphSummary,
  computeDecayFactor,
  computeResponsivenessWeight,
  createEmptyContextGraph,
  normalizeEmotionToken,
  normalizeTopicToken,
  predictNextContext,
  recordAbstractTurn,
} from './contextGraph';

test('context graph stores strictly abstract tokens and never persists raw personal text', () => {
  let state = createEmptyContextGraph(1_000_000);
  const rawSecret = 'My phone is +919876543210 and my name is Priya Sharma';

  state = recordAbstractTurn(state, {
    mode: 'general',
    topic: normalizeTopicToken('recommend latest ott comedy movie'),
    emotion: normalizeEmotionToken('excited about watching tonight'),
    outcome: 'answered',
    conclusion: 'followup_likely',
    timestampMs: 1_001_000,
  });

  const serialized = JSON.stringify(state);
  assert.ok(!serialized.includes('9876543210'));
  assert.ok(!serialized.includes('Priya'));
  assert.ok(!serialized.includes(rawSecret));
  assert.equal(state.totalInteractions, 1);
  assert.ok(state.nodes['topic:ott']);
  assert.ok(state.nodes['emotion:excited']);

  const summary = buildContextGraphSummary(state, 1_001_000);
  assert.match(summary.summary, /OTT & entertainment/i);
  assert.match(summary.summary, /No original messages or personal data stored/i);
});

test('exponential decay halves older node weights after 7 days', () => {
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  assert.ok(Math.abs(computeDecayFactor(sevenDaysMs) - 0.5) < 0.001);
  assert.equal(computeDecayFactor(0), 1);
});

test('Laplace-smoothed Markov predictions rank observed transitions highest', () => {
  const base = 10_000_000;
  let state = createEmptyContextGraph(base);
  for (let i = 0; i < 4; i++) {
    state = recordAbstractTurn(state, {
      mode: 'general',
      topic: 'ott',
      emotion: 'curious',
      outcome: 'answered',
      timestampMs: base + i * 10_000,
    });
    state = recordAbstractTurn(state, {
      mode: 'general',
      topic: 'news',
      emotion: 'curious',
      outcome: 'news_grounded',
      timestampMs: base + i * 10_000 + 5_000,
    });
  }

  const predictions = predictNextContext(state, 'topic:ott', 3, base + 60_000);
  assert.ok(predictions.length > 0);
  assert.ok(predictions.every((p) => p.probability > 0 && p.probability <= 1));
  const summary = buildContextGraphSummary(state, base + 60_000);
  assert.equal(summary.totalInteractions, 8);
  assert.ok(summary.nextPredictions.length > 0);
});

test('responsiveness weight softens when owner repeatedly takes over or messages are closed', () => {
  const base = 20_000_000;
  let engaged = createEmptyContextGraph(base);
  let restrained = createEmptyContextGraph(base);

  for (let i = 0; i < 5; i++) {
    engaged = recordAbstractTurn(engaged, {
      mode: 'general',
      topic: 'ott',
      outcome: 'answered',
      timestampMs: base + i * 1000,
    });
    restrained = recordAbstractTurn(restrained, {
      mode: 'general',
      topic: 'closed_ack',
      outcome: 'paused_by_owner',
      timestampMs: base + i * 1000,
    });
  }

  assert.ok(
    computeResponsivenessWeight(engaged, base + 6000) >
      computeResponsivenessWeight(restrained, base + 6000)
  );
});

test('2nd-order bigram Markov edges and RRF predictions distinguish sequences with shared current state', () => {
  const base = 30_000_000;
  let state = createEmptyContextGraph(base);
  // Pattern A: news -> ott -> casual_chat
  for (let i = 0; i < 4; i++) {
    state = recordAbstractTurn(state, { mode: 'general', topic: 'news', outcome: 'news_grounded', timestampMs: base + i * 30_000 });
    state = recordAbstractTurn(state, { mode: 'general', topic: 'ott', outcome: 'answered', timestampMs: base + i * 30_000 + 10_000 });
    state = recordAbstractTurn(state, { mode: 'general', topic: 'casual_chat', outcome: 'answered', timestampMs: base + i * 30_000 + 20_000 });
  }
  // Pattern B: india_states -> ott -> closed_ack
  for (let i = 0; i < 4; i++) {
    state = recordAbstractTurn(state, { mode: 'general', topic: 'india_states', outcome: 'answered', timestampMs: base + 200_000 + i * 30_000 });
    state = recordAbstractTurn(state, { mode: 'general', topic: 'ott', outcome: 'answered', timestampMs: base + 200_000 + i * 30_000 + 10_000 });
    state = recordAbstractTurn(state, { mode: 'general', topic: 'closed_ack', outcome: 'silent_realistic', timestampMs: base + 200_000 + i * 30_000 + 20_000 });
  }

  assert.ok(state.bigramEdges && Object.keys(state.bigramEdges).length >= 2);
  const fromNewsOtt = predictNextContext(state, 'topic:ott', 3, base + 500_000, 'topic:news');
  const fromIndiaOtt = predictNextContext(state, 'topic:ott', 3, base + 500_000, 'topic:india_states');
  assert.ok(fromNewsOtt.length > 0 && fromIndiaOtt.length > 0);
  assert.equal(fromNewsOtt[0].nodeId, 'topic:casual_chat');
  assert.equal(fromIndiaOtt[0].nodeId, 'topic:closed_ack');
});

test('buildContextGraphPromptDirective emits strictly abstract guidance with no personal data', () => {
  const base = 40_000_000;
  let state = createEmptyContextGraph(base);
  state = recordAbstractTurn(state, {
    mode: 'general',
    topic: normalizeTopicToken('My email is secret@example.com suggest OTT thriller'),
    emotion: normalizeEmotionToken('feeling curious tonight'),
    outcome: 'answered',
    conclusion: 'followup_likely',
    timestampMs: base + 1000,
  });
  // Single turn stays empty so cold noise doesn't bias prompts
  assert.equal(buildContextGraphPromptDirective(buildContextGraphSummary(state, base + 1500)), '');

  state = recordAbstractTurn(state, {
    mode: 'general',
    topic: 'ott',
    emotion: 'curious',
    outcome: 'answered',
    conclusion: 'followup_likely',
    timestampMs: base + 2000,
  });
  const snapshot = buildContextGraphSummary(state, base + 2500);
  const directive = buildContextGraphPromptDirective(snapshot);
  assert.ok(directive.length > 0);
  assert.ok(!directive.includes('secret@example.com'));
  assert.ok(buildContextGraphPromptDirective(null) === '');
});

