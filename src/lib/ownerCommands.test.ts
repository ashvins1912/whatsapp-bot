import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOwnerBatchConfirmationPrompt,
  extractAllPhoneSpans,
  extractDueAmount,
  findPhoneSpan,
  formatAmountWithCurrency,
  jidToDigits,
  normalizeTargetPhone,
  parseOwnerCommand,
  parseOwnerCommandChain,
  parseOwnerConfirmationDecision,
  shouldConfirmOwnerCommandBatch,
} from './ownerCommands';

const OWNER = '919812345678';
const self = { chat: 'self' as const, ownerDigits: OWNER };

function cmd(text: string, opts: Parameters<typeof parseOwnerCommand>[1] = self) {
  const r = parseOwnerCommand(text, opts);
  assert.equal(r.kind, 'command', `expected command for "${text}", got ${JSON.stringify(r)}`);
  return (r as Extract<typeof r, { kind: 'command' }>).command;
}

test('self-chat payment command extracts phone, amount, order and note', () => {
  const c = cmd('pay 98765 43210 ₹500 #ORD12 blue shoes');
  assert.equal(c.action, 'PAYMENT_REQUEST');
  assert.equal(c.target_phone, '919876543210');
  assert.equal(c.amount_display, '₹500');
  assert.equal(c.order_id, 'ORD12');
  assert.equal(c.note, 'blue shoes');
});

test('natural phone-first and spaced +91 formats extract phone and due amount with 100% accuracy', () => {
  const a = cmd('9674222014 payment due amount of 100');
  assert.equal(a.action, 'PAYMENT_REQUEST');
  assert.equal(a.target_phone, '919674222014');
  assert.equal(a.amount_display, '100');
  assert.equal(a.explicit_keyword, true);

  const b = cmd('+91 9674222014');
  assert.equal(b.target_phone, '919674222014');
  assert.equal(b.inferred_action, true);

  const c = cmd('+91 96742 22014');
  assert.equal(c.target_phone, '919674222014');
  assert.equal(c.inferred_action, true);

  const d = cmd('+91 96742 22014 payment due amount of 250.50');
  assert.equal(d.target_phone, '919674222014');
  assert.equal(d.amount_display, '250.50');

  const e = cmd('payment due amount of 100 +91 96742 22014');
  assert.equal(e.target_phone, '919674222014');
  assert.equal(e.amount_display, '100');
});

test('multi-word keywords and optional slash map to the right follow-up', () => {
  assert.equal(cmd('Ask to pay 9876543210 1200').action, 'PAYMENT_REQUEST');
  assert.equal(cmd('/follow up +91 98765 43210').action, 'PRODUCT_FOLLOWUP');
  assert.equal(cmd('reminder 9876543210').action, 'REORDER_REMINDER');
  assert.equal(cmd('review 9876543210 order 55').order_id, '55');
  assert.equal(cmd('delivered 9876543210').action, 'ORDER_DELIVERED');
  assert.equal(cmd('help').action, 'HELP');
});

test('amount typed before or right after phone is never merged into the phone number', () => {
  const c1 = cmd('pay 98765 43210 500');
  assert.equal(c1.target_phone, '919876543210');
  assert.equal(c1.amount_display, '500');

  const c2 = cmd('pay 1500 9876543210');
  assert.equal(c2.target_phone, '919876543210');
  assert.equal(c2.amount_display, '1500');

  // Specifically verifies 3-digit amount right before 10-digit phone is not merged!
  const c3 = cmd('pay 500 9674222014');
  assert.equal(c3.target_phone, '919674222014');
  assert.equal(c3.amount_display, '500');

  const c4 = cmd('+91 9674 2220 14 100');
  assert.equal(c4.target_phone, '919674222014');
  assert.equal(c4.amount_display, '100');
});

test('international numbers keep their own country code', () => {
  assert.equal(cmd('pay +1 415 555 0192 $20').target_phone, '14155550192');
  assert.equal(cmd('pay +44 7911 123456').target_phone, '447911123456');
  assert.equal(normalizeTargetPhone('09876543210', OWNER), '919876543210');
});

test('multi-message chaining supports newlines, semicolons, shared headers, and multiple numbers in one line', () => {
  const res1 = parseOwnerCommandChain(
    '9674222014 payment due amount of 100\n+91 98765 43210 due 250; remind 9123456789',
    self
  );
  assert.equal(res1.kind, 'chain');
  if (res1.kind === 'chain') {
    assert.equal(res1.commands.length, 3);
    assert.equal(res1.commands[0].target_phone, '919674222014');
    assert.equal(res1.commands[0].amount_display, '100');
    assert.equal(res1.commands[1].target_phone, '919876543210');
    assert.equal(res1.commands[1].amount_display, '250');
    assert.equal(res1.commands[2].action, 'REORDER_REMINDER');
    assert.equal(res1.commands[2].target_phone, '919123456789');
  }

  // Header context inheritance + multiple numbers in single line
  const res2 = parseOwnerCommandChain(
    'payment due amount of 100\n+91 9674222014\n+91 98765 43210',
    self
  );
  assert.equal(res2.kind, 'chain');
  if (res2.kind === 'chain') {
    assert.equal(res2.commands.length, 2);
    assert.equal(res2.commands[0].target_phone, '919674222014');
    assert.equal(res2.commands[0].amount_display, '100');
    assert.equal(res2.commands[1].target_phone, '919876543210');
    assert.equal(res2.commands[1].amount_display, '100');
  }

  const spans = extractAllPhoneSpans('+91 9674222014 +91 98765 43210', OWNER);
  assert.deepEqual(
    spans.map((s) => s.normalized),
    ['919674222014', '919876543210']
  );
});

test('confirmation decision parser recognizes YES, Confirm / Send, YES <amount>, and REJECT/CANCEL/NO', () => {
  assert.deepEqual(parseOwnerConfirmationDecision('YES'), { decision: 'CONFIRM' });
  assert.deepEqual(parseOwnerConfirmationDecision('confirm'), { decision: 'CONFIRM' });
  assert.deepEqual(parseOwnerConfirmationDecision('Confirm / Send'), { decision: 'CONFIRM' });
  assert.deepEqual(parseOwnerConfirmationDecision('yes 500'), {
    decision: 'CONFIRM',
    amountOverride: '500',
  });
  assert.deepEqual(parseOwnerConfirmationDecision('cancel'), { decision: 'CANCEL' });
  assert.deepEqual(parseOwnerConfirmationDecision('reject'), { decision: 'CANCEL' });
  assert.deepEqual(parseOwnerConfirmationDecision('rejected'), { decision: 'CANCEL' });
  assert.deepEqual(parseOwnerConfirmationDecision('not required'), { decision: 'CANCEL' });
  assert.equal(parseOwnerConfirmationDecision('hello customer'), null);

  const prompt = buildOwnerBatchConfirmationPrompt(
    [cmd('9674222014 payment due amount of 100')],
    'INR'
  );
  assert.match(prompt, /\+919674222014/);
  assert.match(prompt, /₹100/);
  assert.match(prompt, /Message body:/i);
  assert.match(prompt, /payment options/i);
  assert.match(prompt, /Confirm \/ Send/);
  assert.match(prompt, /Reject/);
});

test('self-chat command without a phone reports MISSING_PHONE', () => {
  const r = parseOwnerCommand('pay 500', self);
  assert.equal(r.kind, 'error');
  if (r.kind === 'error') {
    assert.equal(r.keyword, 'pay');
    assert.equal(r.error, 'MISSING_PHONE');
  }
});

test('ordinary text, order numbers, and bot confirmations are not commands', () => {
  assert.equal(parseOwnerCommand('hello how are you', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('✅ Payment request sent to +919876543210', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('📋 Ready to send (1 customer):\n1. +919674222014', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('⚠️ I could not find the customer phone number.', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('payday is friday', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('#ORD9876543210 pay 500', self).kind, 'error');
});

test('customer chat requires a slash and targets that chat', () => {
  const opts = { chat: 'customer' as const, ownerDigits: OWNER, chatDigits: '919876543210' };
  assert.equal(parseOwnerCommand('pay 500 please', opts).kind, 'not_command');
  const c = cmd('/pay 500 #A1', opts);
  assert.equal(c.target_phone, '919876543210');
  assert.equal(c.amount_display, '500');
  assert.equal(c.order_id, 'A1');
});

test('JID helpers, due amount extraction, and currency formatting', () => {
  assert.equal(jidToDigits('919876543210@s.whatsapp.net'), '919876543210');
  assert.equal(jidToDigits('919876543210:12@s.whatsapp.net'), '919876543210');
  assert.equal(jidToDigits('911111111111@s.whatsapp.net in 919876543210@s.whatsapp.net'), '911111111111');
  assert.equal(findPhoneSpan('abc def'), null);
  assert.equal(extractDueAmount('payment due amount of 100').amountDisplay, '100');
  assert.equal(extractDueAmount('bill total Rs. 1,250.50').amountDisplay, '₹1,250.50');
  assert.equal(formatAmountWithCurrency('500', 'INR'), '₹500');
  assert.equal(formatAmountWithCurrency('₹500', 'USD'), '₹500');
  assert.equal(formatAmountWithCurrency('', 'USD'), '');
});

test('shouldConfirmOwnerCommandBatch confirms payment due self-messages by default unless disabled', () => {
  const payDue = cmd('9674222014 payment due amount of 100');
  assert.equal(shouldConfirmOwnerCommandBatch([payDue], 'smart'), true);
  assert.equal(shouldConfirmOwnerCommandBatch([payDue], 'always'), true);
  assert.equal(shouldConfirmOwnerCommandBatch([payDue], 'never'), false);

  const barePhone = cmd('+91 9674222014');
  assert.equal(shouldConfirmOwnerCommandBatch([barePhone], 'smart'), true);

  const reminder = cmd('remind +15550000002');
  assert.equal(shouldConfirmOwnerCommandBatch([reminder], 'smart'), false);
  assert.equal(shouldConfirmOwnerCommandBatch([reminder], 'always'), true);

  const chainWithNoConfirm = parseOwnerCommandChain('9674222014 payment due amount of 100 no confirm', self);
  assert.equal(chainWithNoConfirm.kind, 'chain');
  if (chainWithNoConfirm.kind === 'chain') {
    assert.equal(chainWithNoConfirm.confirm_override, 'never');
    assert.equal(
      shouldConfirmOwnerCommandBatch(chainWithNoConfirm.commands, chainWithNoConfirm.confirm_override),
      false
    );
  }
});

test('local currency resolution and multi-currency formatting cover India, UAE, Europe, UK, and US cleanly', async () => {
  const { resolveLocalCurrencyCode, inferCurrencyFromPhoneDigits } = await import('./geoCurrency');

  assert.equal(inferCurrencyFromPhoneDigits('+919674222014'), 'INR');
  assert.equal(inferCurrencyFromPhoneDigits('+971501234567'), 'AED');
  assert.equal(inferCurrencyFromPhoneDigits('+447911123456'), 'GBP');
  assert.equal(resolveLocalCurrencyCode({ profileCurrency: 'USD', phoneDigits: '+919674222014' }), 'INR');
  assert.equal(resolveLocalCurrencyCode({ explicitCurrency: 'AED', profileCurrency: 'INR', phoneDigits: '+919674222014' }), 'AED');

  assert.equal(formatAmountWithCurrency('100', 'INR'), '₹100');
  assert.equal(formatAmountWithCurrency('100', 'AED'), 'AED 100');
  assert.equal(formatAmountWithCurrency('100', 'GBP'), '£100');
  assert.equal(formatAmountWithCurrency('100', 'EUR'), '€100');
  assert.equal(formatAmountWithCurrency('AED 100', 'USD'), 'AED 100');

  const qrCmd = cmd('9674222014 qr 250');
  assert.equal(qrCmd.action, 'PAYMENT_REQUEST');
  assert.equal(qrCmd.explicit_keyword, true);
  assert.equal(qrCmd.target_phone, '919674222014');
  assert.equal(qrCmd.amount_display, '250');
  assert.equal(qrCmd.note, '');
});
