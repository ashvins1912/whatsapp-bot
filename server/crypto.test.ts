import test from 'node:test';
import assert from 'node:assert/strict';
import {
  constantTimeEqualStrings,
  decryptField,
  encryptField,
  getFieldEncryptionKey,
  hashPasswordScrypt,
  sha256Hex,
  verifyPasswordHash,
} from './crypto';

test('AES-256-GCM encryptField and decryptField round-trip and reject tampering', () => {
  const key = getFieldEncryptionKey('unit-test-secret-material-32-chars');
  const secretPrompt = 'You are an encrypted AI concierge for Acme.';
  const cipher = encryptField(secretPrompt, key);

  assert.ok(cipher.startsWith('enc:v1:'));
  assert.notEqual(cipher, secretPrompt);
  assert.equal(decryptField(cipher, key), secretPrompt);

  // Tamper with ciphertext
  const tampered = cipher.slice(0, -4) + 'AAAA';
  assert.equal(decryptField(tampered, key), '');

  // Legacy plaintext compatibility
  assert.equal(decryptField('legacy plaintext', key), 'legacy plaintext');
});

test('scrypt password hashing verifies valid passwords and rejects invalid ones', async () => {
  const hash = await hashPasswordScrypt('RelayDemo#2026!');
  assert.ok(hash.startsWith('scrypt:v1:'));

  const ok = await verifyPasswordHash('RelayDemo#2026!', hash);
  assert.equal(ok.valid, true);
  assert.equal(ok.needsRehash, false);

  const bad = await verifyPasswordHash('WrongPass#2026!', hash);
  assert.equal(bad.valid, false);
});

test('sha256Hex and constantTimeEqualStrings work deterministically', () => {
  assert.equal(sha256Hex('abc').length, 64);
  assert.equal(constantTimeEqualStrings('secret-a', 'secret-a'), true);
  assert.equal(constantTimeEqualStrings('secret-a', 'secret-b'), false);
  assert.equal(constantTimeEqualStrings('short', 'much-longer'), false);
});
