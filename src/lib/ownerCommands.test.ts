import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findPhoneSpan,
  formatAmountWithCurrency,
  jidToDigits,
  normalizeTargetPhone,
  parseOwnerCommand,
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

test('multi-word keywords and optional slash map to the right follow-up', () => {
  assert.equal(cmd('Ask to pay 9876543210 1200').action, 'PAYMENT_REQUEST');
  assert.equal(cmd('/follow up +91 98765 43210').action, 'PRODUCT_FOLLOWUP');
  assert.equal(cmd('reminder 9876543210').action, 'REORDER_REMINDER');
  assert.equal(cmd('review 9876543210 order 55').order_id, '55');
  assert.equal(cmd('delivered 9876543210').action, 'ORDER_DELIVERED');
  assert.equal(cmd('help').action, 'HELP');
});

test('amount typed right after the phone is not merged into the number', () => {
  const c = cmd('pay 98765 43210 500');
  assert.equal(c.target_phone, '919876543210');
  assert.equal(c.amount_display, '500');
  const c2 = cmd('pay 1500 9876543210');
  assert.equal(c2.target_phone, '919876543210');
  assert.equal(c2.amount_display, '1500');
});

test('international numbers keep their own country code', () => {
  assert.equal(cmd('pay +1 415 555 0192 $20').target_phone, '14155550192');
  assert.equal(cmd('pay +44 7911 123456').target_phone, '447911123456');
  assert.equal(normalizeTargetPhone('09876543210', OWNER), '919876543210');
});

test('self-chat command without a phone reports MISSING_PHONE', () => {
  const r = parseOwnerCommand('pay 500', self);
  assert.deepEqual(r, { kind: 'error', keyword: 'pay', error: 'MISSING_PHONE' });
});

test('ordinary text and bot confirmations are not commands', () => {
  assert.equal(parseOwnerCommand('hello how are you', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('✅ Payment request sent to +919876543210', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('⚠️ I could not find the customer phone number.', self).kind, 'not_command');
  assert.equal(parseOwnerCommand('payday is friday', self).kind, 'not_command');
});

test('customer chat requires a slash and targets that chat', () => {
  const opts = { chat: 'customer' as const, ownerDigits: OWNER, chatDigits: '919876543210' };
  assert.equal(parseOwnerCommand('pay 500 please', opts).kind, 'not_command');
  const c = cmd('/pay 500 #A1', opts);
  assert.equal(c.target_phone, '919876543210');
  assert.equal(c.amount_display, '500');
  assert.equal(c.order_id, 'A1');
});

test('JID helpers and currency formatting', () => {
  assert.equal(jidToDigits('919876543210@s.whatsapp.net'), '919876543210');
  assert.equal(jidToDigits('919876543210:12@s.whatsapp.net'), '919876543210');
  assert.equal(jidToDigits('911111111111@s.whatsapp.net in 919876543210@s.whatsapp.net'), '911111111111');
  assert.equal(findPhoneSpan('abc def'), null);
  assert.equal(formatAmountWithCurrency('500', 'INR'), '₹500');
  assert.equal(formatAmountWithCurrency('₹500', 'USD'), '₹500');
  assert.equal(formatAmountWithCurrency('', 'USD'), '');
});
