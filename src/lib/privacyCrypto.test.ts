import test from 'node:test';
import assert from 'node:assert/strict';
import {
  E2E_ENVELOPE_PREFIX,
  decryptTextWithPassphraseWebCrypto,
  encryptTextWithPassphraseWebCrypto,
  evaluateKeyStrength,
  parseSelfChatControlCommand,
  redactSecretFromText,
} from './privacyCrypto';

test('evaluateKeyStrength scores weak vs quantum-hardened passphrases with Grover margin', () => {
  const weak = evaluateKeyStrength('1234');
  assert.equal(weak.acceptable, false);
  assert.equal(weak.label, 'Weak');

  const strong = evaluateKeyStrength('River-Falcon-92-Mango#Safe!2026');
  assert.equal(strong.acceptable, true);
  assert.ok(strong.groverMarginBits >= 64 && strong.groverMarginBits <= 128);
  assert.ok(strong.estimatedBits >= 120);
  assert.ok(strong.label === 'Strong' || strong.label === 'Very Strong');
});

test('AES-256-GCM Web Crypto roundtrip succeeds with matching key and fails with wrong key', async () => {
  const secret = 'correct horse battery staple #42';
  const plaintext = 'Private WhatsApp note: appointment at 4pm';
  const sealed = await encryptTextWithPassphraseWebCrypto(plaintext, secret);
  assert.ok(sealed.startsWith(E2E_ENVELOPE_PREFIX));
  assert.ok(!sealed.includes(plaintext));

  const opened = await decryptTextWithPassphraseWebCrypto(sealed, secret);
  assert.equal(opened, plaintext);

  await assert.rejects(
    () => decryptTextWithPassphraseWebCrypto(sealed, 'wrong passphrase entirely'),
    /Invalid|Decryption|wrong|operation-specific/i
  );
});

test('parseSelfChatControlCommand parses English & Hinglish toggles and key commands', () => {
  assert.equal(parseSelfChatControlCommand('auto reply off')?.kind, 'auto_reply_off');
  assert.equal(parseSelfChatControlCommand('bot band karo')?.kind, 'auto_reply_off');
  assert.equal(parseSelfChatControlCommand('auto reply on')?.kind, 'auto_reply_on');
  assert.equal(parseSelfChatControlCommand('bot chalu karo')?.kind, 'auto_reply_on');
  assert.equal(parseSelfChatControlCommand('pause chat')?.kind, 'pause_chat');
  assert.equal(parseSelfChatControlCommand('resume chat')?.kind, 'resume_chat');
  assert.equal(parseSelfChatControlCommand('privacy status')?.kind, 'privacy_status');
  assert.equal(parseSelfChatControlCommand('clear key')?.kind, 'clear_key');

  const setKey = parseSelfChatControlCommand('set key MyUltraSecretPass#99');
  assert.equal(setKey?.kind, 'set_key');
  assert.equal(setKey?.secretKey, 'MyUltraSecretPass#99');

  assert.equal(parseSelfChatControlCommand('hello how are you?'), null);
});

test('redactSecretFromText strips raw encryption passphrases before display or history storage', () => {
  const redacted = redactSecretFromText('set key SuperSecretKey99!');
  assert.ok(!redacted.includes('SuperSecretKey99!'));
  assert.match(redacted, /redacted|key/i);

  const untouched = redactSecretFromText('Recommend a Hindi comedy show');
  assert.equal(untouched, 'Recommend a Hindi comedy show');
});
