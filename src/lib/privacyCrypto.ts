/**
 * Shared privacy, self-chat control command parsing, and client-side Web Crypto
 * end-to-end encryption helpers (AES-256-GCM + PBKDF2-SHA256).
 *
 * Security invariants:
 * - Zero hardcoded secrets or keys.
 * - Raw passphrases are never logged, echoed, or stored.
 * - 256-bit AES-GCM keys provide 256-bit classical security (~128-bit effective
 *   post-quantum margin against Grover's search algorithm).
 */

export const E2E_ENVELOPE_PREFIX = 'enc:e2e:v1:';
export const PBKDF2_ITERATIONS = 310_000;
export const MIN_PASSPHRASE_LENGTH = 8;

export type KeyStrengthLabel = 'Weak' | 'Fair' | 'Strong' | 'Very Strong';

export interface KeyStrengthReport {
  score: 0 | 1 | 2 | 3 | 4;
  label: KeyStrengthLabel;
  estimatedBits: number;
  groverMarginBits: number;
  acceptable: boolean;
  suggestions: string[];
}

export type SelfChatControlKind =
  | 'auto_reply_off'
  | 'auto_reply_on'
  | 'pause_chat'
  | 'resume_chat'
  | 'set_key'
  | 'clear_key'
  | 'privacy_status';

export interface ParsedSelfChatControl {
  kind: SelfChatControlKind;
  secretKey?: string;
  targetPhone?: string;
  cooldownMinutes?: number;
}

export const PRIVACY_DISCLOSURE_COPY = {
  shortMeta:
    'Privacy-first messaging assistant with AES-256-GCM encryption keys, human-reply auto-pause, and anytime self-chat ON/OFF control. We never sell or share private chats.',
  headline: 'Privacy-First & Fully Under Your Control',
  pillars: [
    {
      id: 'no-selling',
      title: 'Private by Default',
      description:
        'We never sell, rent, or use your private conversations for advertising. Minimize stored message previews anytime in Account Safety.',
    },
    {
      id: 'owner-yield',
      title: 'Yields When You Reply',
      description:
        'Whenever you respond personally in a chat (General or Business), the bot automatically steps back so it never talks over you.',
    },
    {
      id: 'self-chat',
      title: 'Anytime Self-Chat ON/OFF',
      description:
        'Send "auto reply off", "auto reply on", "bot band karo", or "privacy status" in your own self-chat anytime to pause or activate replies instantly.',
    },
    {
      id: 'e2e-key',
      title: 'Strong AES-256-GCM Key Lock',
      description:
        'Set a custom encryption passphrase in Account Safety or via self-chat ("set key <passphrase>"). Uses PBKDF2-SHA256 + AES-256-GCM (~128-bit post-quantum Grover margin) and never saves your raw passphrase.',
    },
  ],
  policyCompliance:
    'Designed to respect user privacy and platform messaging policies: no spam blasts, instant human takeover, explicit opt-in controls, and encrypted secret handling.',
} as const;

export const SELF_CHAT_COMMAND_GUIDE: Array<{
  command: string;
  description: string;
}> = [
  { command: 'auto reply off', description: 'Pause automatic replies everywhere (also: bot band karo)' },
  { command: 'auto reply on', description: 'Activate automatic replies (also: bot chalu karo)' },
  { command: 'pause chat', description: 'Mark current chat as owner-replied so the bot stays quiet' },
  { command: 'resume chat', description: 'Let the assistant reply in the current chat again' },
  { command: 'set key <your-passphrase>', description: 'Lock your workspace with an AES-256-GCM encryption key' },
  { command: 'clear key', description: 'Remove your active custom encryption key from memory' },
  { command: 'privacy status', description: 'Check auto-reply state, paused chats, and encryption status' },
];

/**
 * Estimates passphrase entropy conservatively and evaluates suitability for
 * AES-256-GCM key derivation (with Grover's algorithm post-quantum margin).
 */
export function evaluateKeyStrength(rawPassphrase: string): KeyStrengthReport {
  const pass = String(rawPassphrase || '');
  const len = pass.length;
  const suggestions: string[] = [];

  if (len === 0) {
    return {
      score: 0,
      label: 'Weak',
      estimatedBits: 0,
      groverMarginBits: 0,
      acceptable: false,
      suggestions: ['Use at least 8 characters (12+ recommended for strong protection).'],
    };
  }

  let charset = 0;
  const hasLower = /[a-z]/.test(pass);
  const hasUpper = /[A-Z]/.test(pass);
  const hasDigit = /\d/.test(pass);
  const hasSymbol = /[^a-zA-Z0-9\s]/.test(pass);
  const hasSpace = /\s/.test(pass);

  if (hasLower) charset += 26;
  if (hasUpper) charset += 26;
  if (hasDigit) charset += 10;
  if (hasSymbol) charset += 32;
  if (hasSpace) charset += 4;
  if (charset === 0) charset = 16;

  // Penalize repeated single characters or obvious sequences
  const uniqueChars = new Set(pass).size;
  const diversityRatio = Math.min(1, uniqueChars / Math.max(1, Math.min(len, 16)));
  const rawEntropy = len * Math.log2(charset);
  const isCommonPattern = /^(?:1234|password|qwerty|abcdef|0000|1111)/i.test(pass);
  const penalty = isCommonPattern ? 0.45 : diversityRatio < 0.45 ? 0.65 : 1;
  const estimatedBits = Math.min(256, Math.round(rawEntropy * penalty));
  // AES-256 effective quantum security margin is bounded by min(estimatedBits/2, 128)
  const groverMarginBits = Math.min(128, Math.round(estimatedBits / 2));

  if (len < MIN_PASSPHRASE_LENGTH) {
    suggestions.push(`Add at least ${MIN_PASSPHRASE_LENGTH - len} more character(s).`);
  } else if (len < 12) {
    suggestions.push('Use 12–16+ characters or a 4-word passphrase for maximum strength.');
  }
  if (!hasUpper || !hasLower) suggestions.push('Mix uppercase and lowercase letters.');
  if (!hasDigit) suggestions.push('Include at least one number.');
  if (!hasSymbol && !hasSpace) suggestions.push('Add a symbol or space between words.');
  if (isCommonPattern) suggestions.push('Avoid common sequences like "1234" or "password".');

  let score: 0 | 1 | 2 | 3 | 4 = 0;
  let label: KeyStrengthLabel = 'Weak';
  if (estimatedBits >= 96 && len >= 14 && !isCommonPattern) {
    score = 4;
    label = 'Very Strong';
  } else if (estimatedBits >= 68 && len >= 10 && !isCommonPattern) {
    score = 3;
    label = 'Strong';
  } else if (estimatedBits >= 44 && len >= MIN_PASSPHRASE_LENGTH) {
    score = 2;
    label = 'Fair';
  } else if (len >= 6) {
    score = 1;
    label = 'Weak';
  }

  return {
    score,
    label,
    estimatedBits,
    groverMarginBits,
    acceptable: len >= MIN_PASSPHRASE_LENGTH && !isCommonPattern,
    suggestions: suggestions.slice(0, 3),
  };
}

/**
 * Redacts raw encryption key material from any text before storing in history or logs.
 */
export function redactSecretFromText(rawText: string): string {
  const s = String(rawText || '');
  return s.replace(
    /(\b(?:set|update|rotate|change|mera|my|encryption|e2e)?\s*(?:encryption\s+|e2e\s+)?key\s*(?:is|to|=|:)?\s+)(\S[\s\S]*)$/i,
    '$1••••••••'
  );
}

const SET_KEY_RE =
  /^(?:\/)?(?:(?:set|update|rotate|change|use|mera|my|enable)\s+)?(?:e2e\s+|encryption\s+|quantum\s+)?key(?:\s+(?:is|to|as))?\s*[:=-]?\s+(\S.{3,254})$/i;

const CLEAR_KEY_RE =
  /^(?:\/)?(?:clear|remove|delete|forget|reset|disable|off)\s+(?:e2e\s+|encryption\s+|quantum\s+)?key\s*[.!]?$/i;

const DISABLE_ENCRYPTION_RE =
  /^(?:\/)?(?:turn\s+off|disable|stop)\s+(?:e2e\s+|end\s+to\s+end\s+)?encryption\s*[.!]?$/i;

const AUTO_REPLY_OFF_RE =
  /^(?:\/)?(?:(?:turn\s+off|switch\s+off|pause|stop|disable|deactivate|mute)\s+(?:auto[\s-]?reply|autoreply|bot|assistant)|(?:auto[\s-]?reply|autoreply|bot|assistant)\s+(?:off|pause|paused|stop|disable|disabled|deactivate|deactivated|band(?:\s+kar(?:o|do)?)?|roko)|band\s+karo\s+bot|bot\s+band\s+kar(?:\s*do)?|auto[\s-]?reply\s+band(?:\s+kar(?:\s*do)?)?)\s*[.!]?$/i;

const AUTO_REPLY_ON_RE =
  /^(?:\/)?(?:(?:turn\s+on|switch\s+on|resume|start|enable|activate|unmute)\s+(?:auto[\s-]?reply|autoreply|bot|assistant)|(?:auto[\s-]?reply|autoreply|bot|assistant)\s+(?:on|resume|resumed|start|started|enable|enabled|activate|activated|chalu(?:\s+kar(?:o|do)?)?|shuru(?:\s+kar(?:o|do)?)?)|bot\s+chalu\s+kar(?:\s*do)?|auto[\s-]?reply\s+chalu(?:\s+kar(?:\s*do)?)?)\s*[.!]?$/i;

const PAUSE_CHAT_RE =
  /^(?:\/)?(?:pause\s+(?:this\s+)?chat|mute\s+(?:this\s+)?chat|stop\s+replying\s+(?:here|in\s+this\s+chat)|(?:i|owner|user)\s+(?:have\s+)?replied|mark\s+(?:as\s+)?(?:owner\s+)?replied)(?:\s+(\+?\d{7,15}))?(?:\s+(\d{1,4})\s*(?:m|min|mins|minute|minutes))?\s*[.!]?$/i;

const RESUME_CHAT_RE =
  /^(?:\/)?(?:resume\s+(?:this\s+)?chat|unpause\s+(?:this\s+)?chat|unmute\s+(?:this\s+)?chat|start\s+replying\s+(?:here|in\s+this\s+chat)|reactivate\s+(?:this\s+)?chat)(?:\s+(\+?\d{7,15}))?\s*[.!]?$/i;

const PRIVACY_STATUS_RE =
  /^(?:\/)?(?:privacy\s+status|encryption\s+status|e2e\s+status|bot\s+status|auto[\s-]?reply\s+status|key\s+status)\s*[.?!]?$/i;

/**
 * Parses self-chat control commands (English & Hinglish) for toggling auto-reply,
 * pausing/resuming individual chats, setting/clearing AES-256-GCM encryption keys,
 * and checking privacy status.
 */
export function parseSelfChatControlCommand(rawText: string): ParsedSelfChatControl | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed || trimmed.length > 320) return null;

  if (PRIVACY_STATUS_RE.test(trimmed)) {
    return { kind: 'privacy_status' };
  }
  if (AUTO_REPLY_OFF_RE.test(trimmed)) {
    return { kind: 'auto_reply_off' };
  }
  if (AUTO_REPLY_ON_RE.test(trimmed)) {
    return { kind: 'auto_reply_on' };
  }
  if (CLEAR_KEY_RE.test(trimmed) || DISABLE_ENCRYPTION_RE.test(trimmed)) {
    return { kind: 'clear_key' };
  }

  const pauseMatch = PAUSE_CHAT_RE.exec(trimmed);
  if (pauseMatch) {
    const phone = pauseMatch[1] ? pauseMatch[1].replace(/\D/g, '') : undefined;
    const mins = pauseMatch[2] ? Math.min(1440, Math.max(5, Number(pauseMatch[2]))) : undefined;
    return { kind: 'pause_chat', targetPhone: phone, cooldownMinutes: mins };
  }

  const resumeMatch = RESUME_CHAT_RE.exec(trimmed);
  if (resumeMatch) {
    const phone = resumeMatch[1] ? resumeMatch[1].replace(/\D/g, '') : undefined;
    return { kind: 'resume_chat', targetPhone: phone };
  }

  const keyMatch = SET_KEY_RE.exec(trimmed);
  if (keyMatch) {
    const candidate = keyMatch[1].trim().replace(/^["'`]|["'`]$/g, '');
    // Ignore natural questions like "key is required?" or "key features"
    if (
      /\?$/.test(candidate) ||
      /^(?:features?|points?|benefits?|details?|info|information|what|how|why|status|set|clear|remove|help)\b/i.test(
        candidate
      )
    ) {
      return null;
    }
    return { kind: 'set_key', secretKey: candidate };
  }

  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

async function deriveWebCryptoAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    toArrayBuffer(enc.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Browser & Node 20+ compatible AES-256-GCM encryption envelope using PBKDF2-SHA256.
 * Output format: `enc:e2e:v1:<saltB64>:<ivB64>:<ciphertextAndTagB64>`.
 */
export async function encryptTextWithPassphraseWebCrypto(
  plaintext: string,
  passphrase: string
): Promise<string> {
  if (!plaintext) return '';
  if (!passphrase || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Encryption key must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveWebCryptoAesKey(passphrase, salt);
  const enc = new TextEncoder();
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(enc.encode(plaintext))
  );
  return `${E2E_ENVELOPE_PREFIX}${bytesToBase64(salt)}:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

/**
 * Decrypts an `enc:e2e:v1:` envelope produced by `encryptTextWithPassphraseWebCrypto`.
 * Throws if the passphrase is wrong or the ciphertext was modified.
 */
export async function decryptTextWithPassphraseWebCrypto(
  envelope: string,
  passphrase: string
): Promise<string> {
  if (!envelope) return '';
  if (!envelope.startsWith(E2E_ENVELOPE_PREFIX)) return envelope;
  const parts = envelope.slice(E2E_ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted payload.');
  }
  const salt = base64ToBytes(parts[0]);
  const iv = base64ToBytes(parts[1]);
  const cipherBytes = base64ToBytes(parts[2]);
  const key = await deriveWebCryptoAesKey(passphrase, salt);
  const plainBuf = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(cipherBytes)
  );
  return new TextDecoder().decode(plainBuf);
}
