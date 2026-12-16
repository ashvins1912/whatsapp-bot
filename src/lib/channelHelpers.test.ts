import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildWebWidgetEmbedSnippet,
  extractInstagramEvents,
  extractTelegramUpdate,
  isOriginAllowed,
  redactChannelConfig,
  verifyInstagramSignature,
} from './channelHelpers';

test('extractTelegramUpdate parses standard Bot API message update cleanly', () => {
  const parsed = extractTelegramUpdate({
    update_id: 991234,
    message: {
      chat: { id: 4819203 },
      from: { username: 'alice_tg' },
      text: '  pricing details? ',
    },
  });

  assert.deepEqual(parsed, {
    updateId: '991234',
    chatId: '4819203',
    senderLabel: '@alice_tg',
    text: 'pricing details?',
  });

  assert.equal(extractTelegramUpdate({ update_id: 1 }), null);
});

test('extractInstagramEvents extracts customer text and skips echo messages', () => {
  const events = extractInstagramEvents({
    object: 'instagram',
    entry: [
      {
        messaging: [
          {
            sender: { id: 'ig-user-1' },
            message: { mid: 'mid-1', text: 'do you ship?' },
          },
          {
            sender: { id: 'page-id' },
            message: { mid: 'mid-echo', text: 'auto reply', is_echo: true },
          },
        ],
      },
    ],
  });

  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    messageId: 'mid-1',
    senderId: 'ig-user-1',
    text: 'do you ship?',
  });
});

test('verifyInstagramSignature verifies HMAC-SHA256 using timingSafeEqual', () => {
  const secret = 'ig-super-secret';
  const payload = JSON.stringify({ object: 'instagram', entry: [] });
  const validSig = 'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');

  assert.equal(verifyInstagramSignature(payload, validSig, secret), true);
  assert.equal(verifyInstagramSignature(payload, 'sha256=deadbeef', secret), false);
  assert.equal(verifyInstagramSignature(payload, undefined, secret), false);
});

test('isOriginAllowed enforces per-channel allowlist or wildcard', () => {
  assert.equal(isOriginAllowed('https://shop.example.com', '*'), true);
  assert.equal(
    isOriginAllowed('https://shop.example.com', 'https://shop.example.com, https://app.example.com'),
    true
  );
  assert.equal(
    isOriginAllowed('https://evil.example.com', 'https://shop.example.com'),
    false
  );
});

test('redactChannelConfig hides raw secrets and buildWebWidgetEmbedSnippet sanitizes slug', () => {
  const redacted = redactChannelConfig({
    telegram_bot_token: '12345:SECRET',
    telegram_webhook_secret: 'whsec',
    instagram_page_id: '17841400',
    instagram_access_token: 'EAAB...',
    allowed_origins: 'https://example.com',
  });

  assert.equal(redacted.has_telegram_token, true);
  assert.equal(redacted.telegram_secret_set, true);
  assert.equal(redacted.has_instagram_token, true);
  assert.equal(redacted.has_instagram_secret, false);
  assert.equal('telegram_bot_token' in redacted, false);

  const snippet = buildWebWidgetEmbedSnippet('https://bot.example.com/', 'web-a1b2<script>');
  assert.equal(
    snippet,
    '<script src="https://bot.example.com/widget.js" data-channel="web-a1b2script" async></script>'
  );
});
