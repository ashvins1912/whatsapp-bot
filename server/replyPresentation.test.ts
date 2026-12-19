import test from 'node:test';
import assert from 'node:assert/strict';
import {
  operationSelectionId,
  presentWhatsAppReply,
  quickOptionSelectionId,
  resolveButtonOperation,
  resolveQuickOptionChoice,
  resolveReplyChoice,
  stripLinksFromMessageText,
  whatsappPlainLinks,
} from './services/replyPresentation';
import { auditAndPolishResponse, buildInteractiveOptions } from '../src/lib/affectiveEngine';
import { sendGowaPresentedReply } from './gowaClient';
import type { KeywordRule } from '../src/lib/quotaRules';

const rules: KeywordRule[] = [
  { id: 'p', trigger: 'Price', reply: 'Price details', matchType: 'exact' },
  { id: 's', trigger: 'Support', reply: 'Contact support', matchType: 'contains' },
];
const scope = { device: 'fixture-a', sender: '15550000002', key: 'test-only-key' };

test('reply strips links and uses quick_reply button operations only without wa.me or cta_url links', () => {
  const text = 'Visit [checkout](https://example.invalid/pay?id=abc&currency=INR) or https://example.invalid/help';
  const r = presentWhatsAppReply({
    text,
    rules,
    scope,
    enabled: true,
    native: true,
    businessPhone: '919999999999',
  });

  // Never send links in message body
  assert.doesNotMatch(r.body, /https?:\/\//i);
  assert.doesNotMatch(r.body, /wa\.me\//i);
  assert.match(r.body, /Visit checkout/);

  // Only quick_reply buttons are emitted (no cta_url links)
  assert.equal(r.buttons.length, 2);
  assert.ok(r.buttons.every((b) => b.name === 'quick_reply'));
  const button = r.buttons[0];
  assert.equal(resolveReplyChoice(rules, scope, button.params.id)?.id, 'p');

  for (const testScope of [
    { ...scope, device: 'other' },
    { ...scope, sender: 'other' },
    { ...scope, key: 'wrong' },
  ]) {
    assert.equal(resolveReplyChoice(rules, testScope, button.params.id), undefined);
  }
  assert.equal(resolveReplyChoice([{ ...rules[0], reply: 'edited' }], scope, button.params.id), undefined);

  const off = presentWhatsAppReply({ text, rules, scope, enabled: false, native: true });
  assert.equal(off.body, whatsappPlainLinks(text));
  assert.doesNotMatch(off.body, /https?:\/\//i);
  assert.equal(off.buttons.length, 0);

  const self = presentWhatsAppReply({ text, rules, scope, enabled: true, native: false });
  assert.equal(self.buttons.length, 0);
  assert.match(self.body, /Reply with a keyword/);
  assert.doesNotMatch(self.body, /https?:\/\//i);

  const tooLarge = presentWhatsAppReply({
    text: 'क'.repeat(1700),
    rules,
    scope,
    enabled: true,
    native: true,
  });
  assert.equal(tooLarge.buttons.length, 0);
  assert.ok(tooLarge.body.startsWith('क'.repeat(1700)));
});

test('operationSelectionId and resolveButtonOperation sign payment, followup, and owner button actions securely', () => {
  const payUpiId = operationSelectionId(scope, { kind: 'pay_upi', taskId: 'task-123' });
  const confirmId = operationSelectionId(scope, { kind: 'owner_confirm' });
  assert.match(payUpiId, /^rw1_[A-Za-z0-9_-]{24}$/);
  assert.deepEqual(resolveButtonOperation(scope, payUpiId, ['task-123']), {
    kind: 'pay_upi',
    taskId: 'task-123',
  });
  assert.deepEqual(resolveButtonOperation(scope, confirmId), { kind: 'owner_confirm' });
  assert.equal(resolveButtonOperation({ ...scope, sender: 'other' }, payUpiId, ['task-123']), undefined);
});

test('stripLinksFromMessageText removes raw URLs and converts markdown links to clean labels', () => {
  const stripped = stripLinksFromMessageText(
    'Pay now: [Checkout](https://example.invalid/pay?a=1) or check https://wa.me/919999999999?text=hi'
  );
  assert.doesNotMatch(stripped, /https?:\/\//i);
  assert.doesNotMatch(stripped, /wa\.me/i);
  assert.match(stripped, /Checkout/);

  const qa = auditAndPolishResponse({
    draftReply: 'Hello there, check your order status below.',
    emotion: 'neutral',
    strategy: 'warm_assist',
    targetLang: 'en',
    hasInteractiveButtons: true,
  });
  assert.equal(qa.qualityAssurance.checksPassed.includes('Quick-reply buttons ready'), true);
});

test('native validation rejection falls back to plain text only; timeout or missing ack never triggers another send', async () => {
  const menu = {
    body: 'Reply Price or Support',
    buttons: [{ name: 'quick_reply', params: { display_text: 'Price', id: 'id' } }],
  };
  for (const mode of ['validation', 'timeout', 'no-ack', 'success']) {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      assert.equal(new Headers(init?.headers).get('Idempotency-Key'), 'fixture-key');
      if (path === '/send/interactive') {
        if (mode === 'validation') {
          return Response.json({ code: 'VALIDATION_ERROR', message: 'Invalid button' }, { status: 400 });
        }
        if (mode === 'timeout') throw Error('timeout');
        if (mode === 'no-ack') return Response.json({ code: 'SUCCESS', results: {} });
      }
      return Response.json({ code: 'SUCCESS', results: { message_id: 'provider-id' } });
    };
    const operation = () =>
      sendGowaPresentedReply({ baseUrl: 'https://gowa.invalid', fetchImpl }, 'slot', '15550000002', menu, 'fixture-key');
    if (mode === 'timeout' || mode === 'no-ack') await assert.rejects(operation());
    else await operation();
    assert.deepEqual(calls, mode === 'validation' ? ['/send/interactive', '/send/message'] : ['/send/interactive']);
  }
});

test('fallback help message emits native quick_reply buttons for business modes even without saved keyword rules', () => {
  const options = buildInteractiveOptions({
    businessMode: 'support',
    strategy: 'warm_assist',
    targetLang: 'en',
    inferredIntent: null,
  });
  const text =
    'Thanks for messaging us! We are here to help — choose one of the quick options below or reply with a few more details.';

  const presented = presentWhatsAppReply({
    text,
    rules: [],
    options,
    scope,
    enabled: true,
    native: true,
  });

  assert.equal(presented.body, text);
  assert.equal(presented.buttons.length, 3);
  assert.ok(presented.buttons.every((b) => b.name === 'quick_reply'));
  assert.deepEqual(
    presented.buttons.map((b) => b.params.display_text),
    ['View Pricing', 'Opening Hours', 'Track Order']
  );

  const first = presented.buttons[0];
  assert.match(first.params.id, /^rwo1_[A-Za-z0-9_-]{24}$/);
  assert.deepEqual(resolveQuickOptionChoice(scope, first.params.id), {
    label: 'View Pricing',
    payload: 'pricing',
  });

  // Strict scope binding and allowlist enforcement
  for (const badScope of [
    { ...scope, device: 'other' },
    { ...scope, sender: 'other' },
    { ...scope, key: 'wrong' },
  ]) {
    assert.equal(resolveQuickOptionChoice(badScope, first.params.id), undefined);
  }
  const unlistedId = quickOptionSelectionId(scope, 'arbitrary-command-not-in-catalog');
  assert.equal(resolveQuickOptionChoice(scope, unlistedId), undefined);

  // When native buttons are unavailable, fallback lists the options cleanly
  const plain = presentWhatsAppReply({
    text,
    rules: [],
    options,
    scope,
    enabled: true,
    native: false,
  });
  assert.equal(plain.buttons.length, 0);
  assert.match(plain.body, /• View Pricing/);
  assert.match(plain.body, /• Opening Hours/);
  assert.match(plain.body, /• Track Order/);
});

test('presentWhatsAppReply fills remaining slots up to 3 using generated conversational quick options', () => {
  const singleRule: KeywordRule[] = [
    { id: 'r1', trigger: 'pricing', reply: 'Plans start at $29/mo', matchType: 'contains' },
  ];
  const presented = presentWhatsAppReply({
    text: 'Hey! Nice to hear from you.',
    rules: singleRule,
    options: [
      { id: 'qr-en-well', label: 'How are you?', payload: 'How are you doing?' },
      { id: 'qr-en-bday', label: 'Happy birthday!', payload: 'Happy birthday!' },
      { id: 'qr-en-evil', label: 'Injected', payload: 'drop table users' },
    ],
    scope,
    enabled: true,
    native: true,
  });

  assert.equal(presented.buttons.length, 3);
  assert.deepEqual(
    presented.buttons.map((b) => b.params.display_text),
    ['pricing', 'How are you?', 'Happy birthday!']
  );
  assert.equal(
    resolveQuickOptionChoice(scope, presented.buttons[1].params.id)?.payload,
    'How are you doing?'
  );
});

test('suppressed heartfelt replies send clean text with zero buttons even when keyword rules exist', () => {
  const wishReply =
    'Thank you so much ji! Aisi acchi wishes sun kar sach mein bahut khushi hui. Aap bhi hamesha khush raho! 🎂';
  const presented = presentWhatsAppReply({
    text: wishReply,
    rules,
    options: [],
    scope,
    enabled: false,
    choices: false,
    native: true,
  });

  assert.equal(presented.body, wishReply);
  assert.equal(presented.buttons.length, 0);
  assert.doesNotMatch(presented.body, /Reply with a keyword/i);
});
