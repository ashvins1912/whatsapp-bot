import { createHmac } from 'node:crypto';
import type { KeywordRule } from '../../src/lib/quotaRules';
import type { VoiceMode } from '../../src/lib/channelMeta';

export function effectiveVoiceMode(mode: VoiceMode | undefined, enabled: boolean) {
  if (!mode || mode === 'inherit' || mode === 'vosk') return enabled ? 'vosk' : 'numbered';
  return mode;
}

const labels = [
  { pattern: /^(price|pricing|rate|cost|कीमत|रेट|प्राइस)$/u, label: 'Price / कीमत' },
  { pattern: /^(track|tracking|order|orders|status|track order|order status|ऑर्डर|ट्रैक|स्टेटस)$/u, label: 'Track / ऑर्डर' },
  { pattern: /^(help|support|customer support|मदद|समस्या)$/u, label: 'Support / मदद' },
];

export const selectionFormat = /^rw1_[A-Za-z0-9_-]{24}$/;

export function voiceMenu(rules: KeywordRule[], mode: 'buttons' | 'list', device: string, sender: string, key: string) {
  const rows: { id: string; title: string; rule: KeywordRule }[] = [];
  for (const { pattern, label } of labels) {
    const rule = rules.find((r) => pattern.test(r.trigger.normalize('NFKC').trim().toLowerCase()) && r.reply.trim());
    if (!rule) continue;
    // Bind the selection to the recipient, channel, mode and current rule version.
    const id =
      'rw1_' +
      createHmac('sha256', key)
        .update(JSON.stringify(['voice-menu-v1', device, sender, mode, rule.id, rule.trigger, rule.reply]))
        .digest('base64url')
        .slice(0, 24);
    rows.push({ id, title: label, rule });
  }
  if (!rows.length) return null;
  const body =
    'Thanks for your voice note. Tap a button option below.\nकृपया नीचे दिया गया विकल्प चुनें।\n' +
    rows.map((r) => r.rule.trigger).join(' · ');
  const buttons =
    mode === 'buttons'
      ? rows.map(({ id, title }) => ({ name: 'quick_reply', params: { display_text: title, id } }))
      : [
          {
            name: 'single_select',
            params: {
              title: 'Choose / चुनें',
              sections: [{ title: 'Help / सहायता', rows: rows.map(({ id, title }) => ({ id, title })) }],
            },
          },
        ];
  return { body, buttons, rows };
}

export function numberedMenu(rules: KeywordRule[], _link?: string) {
  const offered = rules.filter((r) => r.trigger.trim() && r.reply.trim()).slice(0, 9);
  if (!offered.length) return null;
  const lines = offered.map((r, i) => String(i + 1) + '. ' + r.trigger.replace(/[\r\n\t]+/g, ' ').trim());
  const body = [
    'Thanks for your voice note. Reply with a number within 10 minutes.',
    'कृपया 10 मिनट के अंदर विकल्प का नंबर भेजें।',
    ...lines,
  ].join('\n');
  return { body, offered };
}

/** No model, browser route, media fetch or links are included. */
export function keyboardGuidance(rules: KeywordRule[], _businessPhone?: string) {
  const offered = rules.filter((r) => r.trigger.trim() && r.reply.trim()).slice(0, 9);
  if (!offered.length) return null;
  const lines = offered.map((r) => {
    const keyword = r.trigger.replace(/[\r\n\t]+/g, ' ').trim();
    return '• ' + keyword;
  });
  return [
    '🎙️ Thanks for your voice note!',
    'Tap the message field, then the 🎤 microphone on your phone keyboard. Speak, check the text and tap Send.',
    'कृपया मैसेज बॉक्स खोलें, कीबोर्ड का 🎤 माइक्रोफ़ोन दबाएँ, बोलें और टेक्स्ट भेजें।',
    'Or reply with a keyword below:',
    ...lines,
  ].join('\n');
}
