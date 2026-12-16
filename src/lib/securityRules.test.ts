import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLockoutRemainingSeconds,
  isValidUuid,
  shouldUseDbSsl,
  validatePasswordStrength,
} from './securityRules';

test('validatePasswordStrength enforces 10+ chars and complexity rules', () => {
  const weak = validatePasswordStrength('short');
  assert.equal(weak.valid, false);
  assert.ok(weak.errors.length >= 4);

  const noSymbol = validatePasswordStrength('RelayDemo2026');
  assert.equal(noSymbol.valid, false);
  assert.deepEqual(noSymbol.errors, ['One special character']);

  const strong = validatePasswordStrength('RelayDemo#2026!');
  assert.equal(strong.valid, true);
  assert.equal(strong.score, 4);
  assert.equal(strong.errors.length, 0);
});

test('isValidUuid validates UUIDs and rejects SQL injection / malformed strings', () => {
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidUuid("550e8400' OR '1'='1"), false);
  assert.equal(isValidUuid('../etc/passwd'), false);
});

test('computeLockoutRemainingSeconds calculates remaining seconds accurately', () => {
  const now = 1_700_000_000_000;
  assert.equal(computeLockoutRemainingSeconds(null, now), 0);
  assert.equal(computeLockoutRemainingSeconds(new Date(now - 5000).toISOString(), now), 0);
  assert.equal(computeLockoutRemainingSeconds(new Date(now + 45_200).toISOString(), now), 46);
});

test('shouldUseDbSsl enforces TLS for remote Postgres hosts and honors overrides', () => {
  assert.equal(shouldUseDbSsl('postgresql://user:pass@db.neon.tech:5432/app'), true);
  assert.equal(shouldUseDbSsl('postgresql://user:pass@localhost:5432/app'), false);
  assert.equal(shouldUseDbSsl('postgresql://user:pass@localhost:5432/app?sslmode=require'), true);
  assert.equal(shouldUseDbSsl('postgresql://user:pass@localhost:5432/app', 'true'), true);
});
