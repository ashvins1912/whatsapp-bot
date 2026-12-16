import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAN_DEFINITIONS,
  canAddDevice,
  computeQuotaSummary,
  isValidPlanCode,
  matchKeywordRule,
  sanitizeGowaDeviceId,
  validateDeviceConfigForPlan,
} from './quotaRules';

test('PLAN_DEFINITIONS enforce exact 3-tier limits', () => {
  assert.equal(PLAN_DEFINITIONS.FREE.max_devices, 1);
  assert.equal(PLAN_DEFINITIONS.FREE.monthly_message_limit, 100);
  assert.equal(PLAN_DEFINITIONS.FREE.ai_enabled, false);

  assert.equal(PLAN_DEFINITIONS.PRO.max_devices, 2);
  assert.equal(PLAN_DEFINITIONS.PRO.monthly_message_limit, 2500);
  assert.equal(PLAN_DEFINITIONS.PRO.ai_enabled, true);

  assert.equal(PLAN_DEFINITIONS.BUSINESS.max_devices, 5);
  assert.equal(PLAN_DEFINITIONS.BUSINESS.monthly_message_limit, 15000);
  assert.equal(PLAN_DEFINITIONS.BUSINESS.webhook_forwarding, true);
});

test('computeQuotaSummary transitions nominal -> warning (80%) -> exceeded (100%)', () => {
  const nominal = computeQuotaSummary(45, 100);
  assert.equal(nominal.percentage, 45);
  assert.equal(nominal.remaining, 55);
  assert.equal(nominal.severity, 'nominal');

  const warning = computeQuotaSummary(80, 100);
  assert.equal(warning.percentage, 80);
  assert.equal(warning.remaining, 20);
  assert.equal(warning.severity, 'warning');

  const exceeded = computeQuotaSummary(100, 100);
  assert.equal(exceeded.percentage, 100);
  assert.equal(exceeded.remaining, 0);
  assert.equal(exceeded.severity, 'exceeded');
});

test('canAddDevice strictly checks active count < max_devices', () => {
  assert.equal(canAddDevice(0, 1), true);
  assert.equal(canAddDevice(1, 1), false);
  assert.equal(canAddDevice(1, 2), true);
  assert.equal(canAddDevice(5, 5), false);
});

test('validateDeviceConfigForPlan blocks AI prompt and welcome message on FREE plan', () => {
  const freeWithPrompt = validateDeviceConfigForPlan('FREE', {
    system_prompt: 'You are a helpful sales bot.',
  });
  assert.equal(freeWithPrompt.valid, false);

  const freeWithWelcome = validateDeviceConfigForPlan('FREE', {
    welcome_message: 'Hello!',
  });
  assert.equal(freeWithWelcome.valid, false);

  const freeEmptyPrompt = validateDeviceConfigForPlan('FREE', {
    system_prompt: '   ',
  });
  assert.equal(freeEmptyPrompt.valid, true);

  const proWithPrompt = validateDeviceConfigForPlan('PRO', {
    system_prompt: 'You are a helpful sales bot.',
    welcome_message: 'Welcome to Acme!',
  });
  assert.equal(proWithPrompt.valid, true);
});

test('matchKeywordRule matches exact and contains rules case-insensitively', () => {
  const rules = [
    { id: '1', trigger: 'pricing', reply: 'Plans start at $29/mo', matchType: 'contains' as const },
    { id: '2', trigger: 'help', reply: 'Reply 1 for sales, 2 for support', matchType: 'exact' as const },
  ];

  assert.equal(matchKeywordRule('Can you send PRICING?', rules)?.id, '1');
  assert.equal(matchKeywordRule('help', rules)?.id, '2');
  assert.equal(matchKeywordRule('I need help please', rules), null);
  assert.equal(matchKeywordRule('hello there', rules), null);
});

test('isValidPlanCode and sanitizeGowaDeviceId validate inputs safely', () => {
  assert.equal(isValidPlanCode('PRO'), true);
  assert.equal(isValidPlanCode('ENTERPRISE'), false);
  assert.equal(sanitizeGowaDeviceId('Tenant 01 / Main!'), 'tenant-01-main');
});
