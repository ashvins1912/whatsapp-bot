import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveVoiceMode, numberedMenu, keyboardGuidance, voiceMenu } from './services/voiceMenu';

const rules = Array.from({ length: 12 }, (_, i) => ({
  id: String(i),
  trigger: i ? 'Topic ' + i : 'price',
  reply: 'Private answer ' + i,
  matchType: 'exact' as const,
}));

test('models off routes to numbered menu and respects device overrides', () => {
  assert.equal(effectiveVoiceMode(undefined, false), 'numbered');
  assert.equal(effectiveVoiceMode('vosk', false), 'numbered');
  assert.equal(effectiveVoiceMode('inherit', true), 'vosk');
  assert.equal(effectiveVoiceMode('numbered', true), 'numbered');
  assert.equal(effectiveVoiceMode('off', false), 'off');
});

test('numbered prompt uses first nine configured triggers without reply text or links', () => {
  const menu = numberedMenu(rules, 'https://example.invalid/speak/abc')!;
  assert.equal(menu.offered.length, 9);
  assert.ok(menu.body.includes('9. Topic 8'));
  assert.doesNotMatch(menu.body, /Private answer|Topic 9|https?:\/\//i);
  assert.equal(numberedMenu([]), null);
});

test('native selection bound to current rule, sender, device and mode', () => {
  const row = (d = 'a', s = '1', r = rules) => voiceMenu(r, 'buttons', d, s, 'secret')!.rows[0].id;
  for (const other of [
    row('b'),
    row('a', '2'),
    row('a', '1', [{ ...rules[0], reply: 'changed' }]),
    voiceMenu(rules, 'list', 'a', '1', 'secret')!.rows[0].id,
  ]) {
    assert.notEqual(row(), other);
  }
});

test('keyboard guidance is stateless, bilingual, link-free, and only advertises configured keywords', () => {
  assert.equal(effectiveVoiceMode('keyboard', true), 'keyboard');
  assert.equal(effectiveVoiceMode('keyboard', false), 'keyboard');
  const prompt = keyboardGuidance(rules, '+919999999999')!;
  assert.match(prompt, /keyboard/i);
  assert.match(prompt, /माइक्रोफ़ोन/);
  assert.ok(prompt.includes('• price'));
  assert.ok(prompt.includes('• Topic 1'));
  assert.doesNotMatch(prompt, /Private answer|Topic 9|\/speak\/|https?:\/\/|wa\.me/i);
  assert.equal(keyboardGuidance([], '+919999999999'), null);
});
