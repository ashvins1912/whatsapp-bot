import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSLATIONS, UI_LANGUAGES, translateText, type TranslationKey } from './i18n';

test('all UI languages define every translation key with non-empty strings', () => {
  const baseKeys = Object.keys(TRANSLATIONS.en) as TranslationKey[];
  for (const lang of UI_LANGUAGES) {
    const dict = TRANSLATIONS[lang.code];
    assert.ok(dict, `Missing dictionary for ${lang.code}`);
    for (const key of baseKeys) {
      assert.equal(typeof dict[key], 'string', `Missing key ${key} in ${lang.code}`);
      assert.ok(dict[key].trim().length > 0, `Empty key ${key} in ${lang.code}`);
    }
  }
});

test('translateText interpolates variables cleanly in Hinglish, Hindi, and English', () => {
  const enMsg = translateText('en', 'usage_replies_remaining', { count: 42 });
  assert.equal(enMsg, '42 replies left this month');

  const hinglishMsg = translateText('hi-Latn', 'usage_replies_remaining', { count: 42 });
  assert.equal(hinglishMsg, '42 replies bache hain');

  const hiMsg = translateText('hi', 'usage_replies_remaining', { count: 42 });
  assert.ok(hiMsg.includes('42'));
});
