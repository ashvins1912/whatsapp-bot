import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  E2E_ENVELOPE_PREFIX,
  MIN_PASSPHRASE_LENGTH,
  PBKDF2_ITERATIONS,
  evaluateKeyStrength,
  type KeyStrengthLabel,
} from '../../src/lib/privacyCrypto';

export interface PausedChatEntry {
  scopeKey: string;
  contactKey: string;
  pausedAt: number;
  expiresAt: number;
  reason: 'owner_replied' | 'manual_pause';
}

export interface PersistedEncryptionMeta {
  enabled: boolean;
  saltHex: string;
  fingerprintHex: string;
  strengthLabel: KeyStrengthLabel;
  estimatedBits: number;
  groverMarginBits: number;
  algorithm: 'AES-256-GCM + PBKDF2-SHA256';
  updatedAt: string | null;
}

export interface TenantPrivacyRecord {
  autoReplyEnabled: boolean;
  autoPauseOnOwnerReply: boolean;
  ownerTakeoverCooldownMinutes: number;
  zeroPlaintextLogs: boolean;
  encryption: PersistedEncryptionMeta;
  pausedChats: Record<string, PausedChatEntry>;
  updatedAt: string;
}

export interface PublicPrivacyStatus {
  autoReplyEnabled: boolean;
  autoPauseOnOwnerReply: boolean;
  ownerTakeoverCooldownMinutes: number;
  zeroPlaintextLogs: boolean;
  encryption: {
    enabled: boolean;
    unlocked: boolean;
    fingerprint: string | null;
    strengthLabel: KeyStrengthLabel | null;
    estimatedBits: number;
    groverMarginBits: number;
    algorithm: 'AES-256-GCM + PBKDF2-SHA256';
    updatedAt: string | null;
  };
  pausedChats: Array<{
    scopeKey: string;
    contactKey: string;
    pausedAt: string;
    expiresAt: string;
    reason: 'owner_replied' | 'manual_pause';
  }>;
  updatedAt: string;
}

interface PrivacyStoreData {
  version: 1;
  tenants: Record<string, TenantPrivacyRecord>;
}

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), '.data', 'privacy-state.json');
const MAX_TENANTS = 400;
const MAX_PAUSED_CHATS_PER_TENANT = 250;
const DEFAULT_COOLDOWN_MINUTES = 60;

let storeFilePath = DEFAULT_STORE_PATH;
let cachedStore: PrivacyStoreData | null = null;
let lastStoreMtimeMs = 0;

// In-memory only: derived 256-bit keys are NEVER persisted to disk.
const activeDerivedKeys = new Map<string, Buffer>();

export function setPrivacyStorePathForTests(customPath: string | null): void {
  storeFilePath = customPath || DEFAULT_STORE_PATH;
  cachedStore = null;
  lastStoreMtimeMs = 0;
  activeDerivedKeys.clear();
}

function sanitizeKey(raw: string): string {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9:@._-]/g, '').slice(0, 120) || 'default';
}

function makeChatKey(scopeKey: string, contactKey: string): string {
  return `${sanitizeKey(scopeKey)}::${sanitizeKey(contactKey)}`;
}

function createEmptyEncryptionMeta(): PersistedEncryptionMeta {
  return {
    enabled: false,
    saltHex: '',
    fingerprintHex: '',
    strengthLabel: 'Weak',
    estimatedBits: 0,
    groverMarginBits: 0,
    algorithm: 'AES-256-GCM + PBKDF2-SHA256',
    updatedAt: null,
  };
}

function createDefaultRecord(): TenantPrivacyRecord {
  return {
    autoReplyEnabled: true,
    autoPauseOnOwnerReply: true,
    ownerTakeoverCooldownMinutes: DEFAULT_COOLDOWN_MINUTES,
    zeroPlaintextLogs: true,
    encryption: createEmptyEncryptionMeta(),
    pausedChats: {},
    updatedAt: new Date().toISOString(),
  };
}

function loadStore(): PrivacyStoreData {
  try {
    if (fs.existsSync(storeFilePath)) {
      const stat = fs.statSync(storeFilePath);
      if (cachedStore && stat.mtimeMs === lastStoreMtimeMs) {
        return cachedStore;
      }
      const raw = fs.readFileSync(storeFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PrivacyStoreData>;
      if (parsed && typeof parsed === 'object' && parsed.version === 1 && parsed.tenants) {
        cachedStore = { version: 1, tenants: parsed.tenants };
        lastStoreMtimeMs = stat.mtimeMs;
        return cachedStore;
      }
    }
  } catch {
    // Non-fatal fallback to in-memory store
  }
  if (!cachedStore) {
    cachedStore = { version: 1, tenants: {} };
  }
  return cachedStore;
}

function saveStore(store: PrivacyStoreData): void {
  try {
    const dir = path.dirname(storeFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${storeFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, storeFilePath);
    try {
      lastStoreMtimeMs = fs.statSync(storeFilePath).mtimeMs;
    } catch {
      lastStoreMtimeMs = Date.now();
    }
  } catch {
    // Non-fatal in read-only containers
  }
}

function ensureRecord(store: PrivacyStoreData, rawTenantKey: string): TenantPrivacyRecord {
  const key = sanitizeKey(rawTenantKey);
  if (!store.tenants[key]) {
    const keys = Object.keys(store.tenants);
    if (keys.length >= MAX_TENANTS) {
      keys.sort((a, b) => (store.tenants[a]?.updatedAt || '').localeCompare(store.tenants[b]?.updatedAt || ''));
      if (keys[0]) {
        delete store.tenants[keys[0]];
        activeDerivedKeys.delete(keys[0]);
      }
    }
    store.tenants[key] = createDefaultRecord();
  }
  return store.tenants[key];
}

function pruneExpiredPausedChats(record: TenantPrivacyRecord, now = Date.now()): boolean {
  let changed = false;
  for (const [k, entry] of Object.entries(record.pausedChats)) {
    if (!entry || entry.expiresAt <= now) {
      delete record.pausedChats[k];
      changed = true;
    }
  }
  return changed;
}

export function getTenantPrivacyStatus(rawTenantKey: string): PublicPrivacyStatus {
  const store = loadStore();
  const key = sanitizeKey(rawTenantKey);
  const record = ensureRecord(store, key);
  if (pruneExpiredPausedChats(record)) {
    record.updatedAt = new Date().toISOString();
    saveStore(store);
  }
  const unlocked = activeDerivedKeys.has(key);
  const pausedList = Object.values(record.pausedChats)
    .sort((a, b) => b.pausedAt - a.pausedAt)
    .slice(0, 40)
    .map((entry) => ({
      scopeKey: entry.scopeKey,
      contactKey: entry.contactKey,
      pausedAt: new Date(entry.pausedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      reason: entry.reason,
    }));

  return {
    autoReplyEnabled: record.autoReplyEnabled,
    autoPauseOnOwnerReply: record.autoPauseOnOwnerReply,
    ownerTakeoverCooldownMinutes: record.ownerTakeoverCooldownMinutes,
    zeroPlaintextLogs: record.zeroPlaintextLogs,
    encryption: {
      enabled: record.encryption.enabled,
      unlocked,
      fingerprint: record.encryption.fingerprintHex
        ? record.encryption.fingerprintHex.slice(0, 12).toUpperCase()
        : null,
      strengthLabel: record.encryption.enabled ? record.encryption.strengthLabel : null,
      estimatedBits: record.encryption.estimatedBits,
      groverMarginBits: record.encryption.groverMarginBits,
      algorithm: 'AES-256-GCM + PBKDF2-SHA256',
      updatedAt: record.encryption.updatedAt,
    },
    pausedChats: pausedList,
    updatedAt: record.updatedAt,
  };
}

export function updateTenantPrivacySettings(
  rawTenantKey: string,
  patch: {
    autoReplyEnabled?: boolean;
    autoPauseOnOwnerReply?: boolean;
    ownerTakeoverCooldownMinutes?: number;
    zeroPlaintextLogs?: boolean;
  }
): PublicPrivacyStatus {
  const store = loadStore();
  const record = ensureRecord(store, rawTenantKey);
  if (typeof patch.autoReplyEnabled === 'boolean') {
    record.autoReplyEnabled = patch.autoReplyEnabled;
  }
  if (typeof patch.autoPauseOnOwnerReply === 'boolean') {
    record.autoPauseOnOwnerReply = patch.autoPauseOnOwnerReply;
  }
  if (typeof patch.ownerTakeoverCooldownMinutes === 'number' && Number.isFinite(patch.ownerTakeoverCooldownMinutes)) {
    record.ownerTakeoverCooldownMinutes = Math.min(1440, Math.max(5, Math.round(patch.ownerTakeoverCooldownMinutes)));
  }
  if (typeof patch.zeroPlaintextLogs === 'boolean') {
    record.zeroPlaintextLogs = patch.zeroPlaintextLogs;
  }
  record.updatedAt = new Date().toISOString();
  saveStore(store);
  return getTenantPrivacyStatus(rawTenantKey);
}

/**
 * Derives a 256-bit key in memory using PBKDF2-SHA256 (310,000 iterations).
 * Only random salt + SHA-256 verification fingerprint + strength metadata are saved on disk;
 * the raw passphrase is never persisted or returned.
 */
export function setTenantEncryptionKey(
  rawTenantKey: string,
  passphrase: string
): PublicPrivacyStatus {
  const cleanPass = String(passphrase || '');
  if (cleanPass.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Encryption key must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
  if (cleanPass.length > 256) {
    throw new Error('Encryption key must be 256 characters or fewer.');
  }
  const strength = evaluateKeyStrength(cleanPass);
  if (!strength.acceptable) {
    throw new Error(strength.suggestions[0] || 'Please choose a stronger encryption passphrase.');
  }

  const key = sanitizeKey(rawTenantKey);
  const store = loadStore();
  const record = ensureRecord(store, key);

  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(cleanPass, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const fingerprintHex = crypto
    .createHash('sha256')
    .update(Buffer.concat([Buffer.from('relaywa-e2e-fp:v1:'), derived]))
    .digest('hex');

  activeDerivedKeys.set(key, derived);
  record.encryption = {
    enabled: true,
    saltHex: salt.toString('hex'),
    fingerprintHex,
    strengthLabel: strength.label,
    estimatedBits: strength.estimatedBits,
    groverMarginBits: strength.groverMarginBits,
    algorithm: 'AES-256-GCM + PBKDF2-SHA256',
    updatedAt: new Date().toISOString(),
  };
  record.updatedAt = record.encryption.updatedAt!;
  saveStore(store);
  return getTenantPrivacyStatus(key);
}

export function clearTenantEncryptionKey(rawTenantKey: string): PublicPrivacyStatus {
  const key = sanitizeKey(rawTenantKey);
  activeDerivedKeys.delete(key);
  const store = loadStore();
  const record = ensureRecord(store, key);
  record.encryption = createEmptyEncryptionMeta();
  record.updatedAt = new Date().toISOString();
  saveStore(store);
  return getTenantPrivacyStatus(key);
}

export function isTenantKeyUnlocked(rawTenantKey: string): boolean {
  return activeDerivedKeys.has(sanitizeKey(rawTenantKey));
}

export function encryptForTenant(rawTenantKey: string, plaintext: string): string {
  if (!plaintext) return '';
  const key = sanitizeKey(rawTenantKey);
  const derived = activeDerivedKeys.get(key);
  if (!derived) {
    throw new Error('Encryption key is not active for this workspace.');
  }
  const store = loadStore();
  const record = ensureRecord(store, key);
  const salt = record.encryption.saltHex ? Buffer.from(record.encryption.saltHex, 'hex') : crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derived, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, tag]);
  return `${E2E_ENVELOPE_PREFIX}${salt.toString('base64')}:${iv.toString('base64')}:${combined.toString('base64')}`;
}

export function decryptForTenant(rawTenantKey: string, envelope: string): string {
  if (!envelope) return '';
  if (!envelope.startsWith(E2E_ENVELOPE_PREFIX)) return envelope;
  const key = sanitizeKey(rawTenantKey);
  const derived = activeDerivedKeys.get(key);
  if (!derived) {
    throw new Error('Encryption key is locked. Enter your key to decrypt.');
  }
  const parts = envelope.slice(E2E_ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted payload.');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const combined = Buffer.from(parts[2], 'base64');
  if (combined.length < 16) throw new Error('Invalid ciphertext length.');
  const tag = combined.subarray(combined.length - 16);
  const ciphertext = combined.subarray(0, combined.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', derived, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function recordOwnerTakeover(
  rawTenantKey: string,
  scopeKey: string,
  contactKey: string,
  options?: {
    reason?: 'owner_replied' | 'manual_pause';
    cooldownMinutes?: number;
  }
): PausedChatEntry {
  const store = loadStore();
  const record = ensureRecord(store, rawTenantKey);
  pruneExpiredPausedChats(record);
  const now = Date.now();
  const mins = options?.cooldownMinutes
    ? Math.min(1440, Math.max(5, Math.round(options.cooldownMinutes)))
    : record.ownerTakeoverCooldownMinutes || DEFAULT_COOLDOWN_MINUTES;

  const entry: PausedChatEntry = {
    scopeKey: sanitizeKey(scopeKey),
    contactKey: sanitizeKey(contactKey),
    pausedAt: now,
    expiresAt: now + mins * 60_000,
    reason: options?.reason || 'owner_replied',
  };

  const composite = makeChatKey(entry.scopeKey, entry.contactKey);
  const entries = Object.keys(record.pausedChats);
  if (!record.pausedChats[composite] && entries.length >= MAX_PAUSED_CHATS_PER_TENANT) {
    entries.sort((a, b) => (record.pausedChats[a]?.pausedAt || 0) - (record.pausedChats[b]?.pausedAt || 0));
    if (entries[0]) delete record.pausedChats[entries[0]];
  }
  record.pausedChats[composite] = entry;
  record.updatedAt = new Date().toISOString();
  saveStore(store);
  return { ...entry };
}

export function clearOwnerTakeover(
  rawTenantKey: string,
  scopeKey: string,
  contactKey: string
): boolean {
  const store = loadStore();
  const record = ensureRecord(store, rawTenantKey);
  const composite = makeChatKey(scopeKey, contactKey);
  const existed = Boolean(record.pausedChats[composite]);
  if (existed) {
    delete record.pausedChats[composite];
    record.updatedAt = new Date().toISOString();
    saveStore(store);
  }
  return existed;
}

export function isChatSuppressedByOwner(
  rawTenantKey: string,
  scopeKey: string,
  contactKey: string
): {
  suppressed: boolean;
  reason?: 'AUTO_REPLY_PAUSED' | 'USER_RESPONDED_TAKEOVER' | 'CHAT_PAUSED';
  expiresAt?: number;
} {
  const store = loadStore();
  const key = sanitizeKey(rawTenantKey);
  const record = store.tenants[key];
  if (!record) return { suppressed: false };

  if (!record.autoReplyEnabled) {
    return { suppressed: true, reason: 'AUTO_REPLY_PAUSED' };
  }

  const composite = makeChatKey(scopeKey, contactKey);
  const entry = record.pausedChats[composite];
  if (!entry) return { suppressed: false };

  if (entry.expiresAt <= Date.now()) {
    delete record.pausedChats[composite];
    saveStore(store);
    return { suppressed: false };
  }

  return {
    suppressed: true,
    reason: entry.reason === 'owner_replied' ? 'USER_RESPONDED_TAKEOVER' : 'CHAT_PAUSED',
    expiresAt: entry.expiresAt,
  };
}

export function formatPrivacyStatusSummary(
  status: PublicPrivacyStatus,
  language: 'en' | 'hi-Latn' | 'hi' | 'es' = 'en'
): string {
  const isHi = language === 'hi-Latn' || language === 'hi';
  const botLine = status.autoReplyEnabled
    ? isHi
      ? 'Auto-reply: ON'
      : 'Auto-reply: Active (ON)'
    : isHi
      ? 'Auto-reply: OFF (Paused)'
      : 'Auto-reply: Paused (OFF)';
  const takeoverLine = status.autoPauseOnOwnerReply
    ? isHi
      ? `Owner reply par auto-pause: ON (${status.ownerTakeoverCooldownMinutes} min)`
      : `Pause when you reply: ON (${status.ownerTakeoverCooldownMinutes} min)`
    : isHi
      ? 'Owner reply par auto-pause: OFF'
      : 'Pause when you reply: OFF';
  const keyLine = status.encryption.enabled
    ? status.encryption.unlocked
      ? `Encryption: Active · ${status.encryption.algorithm} (ID ${status.encryption.fingerprint || 'LOCKED'}, ~${status.encryption.groverMarginBits}-bit quantum margin)`
      : `Encryption: Configured (locked — re-enter key to unlock)`
    : isHi
      ? 'Encryption key: Set nahi hai ("set key <passphrase>" bhejein)'
      : 'Encryption key: Not set (send "set key <passphrase>" anytime)';
  const pausedCount = status.pausedChats.length;
  const pausedLine = isHi
    ? `Paused chats: ${pausedCount}`
    : `Paused chats: ${pausedCount}`;
  return [
    isHi ? 'Privacy & Control Status:' : 'Privacy & Control Status:',
    `• ${botLine}`,
    `• ${takeoverLine}`,
    `• ${keyLine}`,
    `• ${pausedLine}`,
    isHi
      ? '\nCommands: "auto reply off", "auto reply on", "pause chat", "resume chat", "clear key".'
      : '\nCommands: "auto reply off", "auto reply on", "pause chat", "resume chat", "clear key".',
  ].join('\n');
}

export function clearTenantPrivacyStateForTests(rawTenantKey: string): void {
  const key = sanitizeKey(rawTenantKey);
  activeDerivedKeys.delete(key);
  const store = loadStore();
  delete store.tenants[key];
  saveStore(store);
}
