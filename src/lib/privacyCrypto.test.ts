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

test('parseSelfChatControlCommand parses bot handoff, seen-message reply, and auto-assign commands without collisions', () => {
  const assignNew = parseSelfChatControlCommand('assign bot +91 98765 43210 new');
  assert.equal(assignNew?.kind, 'assign_bot');
  assert.equal(assignNew?.targetPhone, '919876543210');
  assert.equal(assignNew?.assignMode, 'new_only');

  const assignNow = parseSelfChatControlCommand('assign bot +919876543210 now 30m');
  assert.equal(assignNow?.kind, 'assign_bot');
  assert.equal(assignNow?.targetPhone, '919876543210');
  assert.equal(assignNow?.assignMode, 'reply_and_new');
  assert.equal(assignNow?.cooldownMinutes, 30);

  const botReply = parseSelfChatControlCommand('bot reply +919876543210');
  assert.equal(botReply?.kind, 'assign_bot');
  assert.equal(botReply?.targetPhone, '919876543210');
  assert.equal(botReply?.assignMode, 'reply_and_new');

  const replySeen = parseSelfChatControlCommand('reply seen +919876543210');
  assert.equal(replySeen?.kind, 'assign_bot');
  assert.equal(replySeen?.targetPhone, '919876543210');
  assert.equal(replySeen?.assignMode, 'reply_and_new');

  const unassign = parseSelfChatControlCommand('unassign bot +919876543210');
  assert.equal(unassign?.kind, 'unassign_bot');
  assert.equal(unassign?.targetPhone, '919876543210');

  assert.equal(parseSelfChatControlCommand('assign all pending')?.kind, 'assign_all_pending');
  assert.equal(parseSelfChatControlCommand('sabko bot reply')?.kind, 'assign_all_pending');
  assert.equal(parseSelfChatControlCommand('pending chats')?.kind, 'pending_chats');
  assert.equal(parseSelfChatControlCommand('waiting chats')?.kind, 'pending_chats');

  const autoOn = parseSelfChatControlCommand('auto assign 5m');
  assert.equal(autoOn?.kind, 'auto_assign_setting');
  assert.equal(autoOn?.autoAssignEnabled, true);
  assert.equal(autoOn?.autoAssignMinutes, 5);

  const autoHours = parseSelfChatControlCommand('auto assign 2h');
  assert.equal(autoHours?.kind, 'auto_assign_setting');
  assert.equal(autoHours?.autoAssignEnabled, true);
  assert.equal(autoHours?.autoAssignMinutes, 120);

  const autoOff = parseSelfChatControlCommand('auto assign off');
  assert.equal(autoOff?.kind, 'auto_assign_setting');
  assert.equal(autoOff?.autoAssignEnabled, false);

  // Non-collision checks with payment commands and normal chat
  assert.equal(parseSelfChatControlCommand('pay +919876543210 500'), null);
  assert.equal(parseSelfChatControlCommand('received 500 from +919876543210'), null);
  assert.equal(parseSelfChatControlCommand('I will reply to you soon'), null);
});

