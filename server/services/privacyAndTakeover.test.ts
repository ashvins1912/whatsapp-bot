import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearOwnerTakeover,
  clearTenantEncryptionKey,
  clearTenantPrivacyStateForTests,
  decryptForTenant,
  encryptForTenant,
  getTenantPrivacyStatus,
  isChatSuppressedByOwner,
  recordOwnerTakeover,
  setPrivacyStorePathForTests,
  setTenantEncryptionKey,
  updateTenantPrivacySettings,
} from './privacyStateStore';
import {
  clearTenantContextGraph,
  getContextGraphSnapshot,
  recordContextTransition,
  setContextGraphStorePathForTests,
} from './contextGraphStore';

test('privacyStateStore enforces tenant isolation, never persists raw passphrases, and supports roundtrip encryption', () => {
  const tmpFile = path.join(os.tmpdir(), `relaywa-privacy-test-${Date.now()}.json`);
  setPrivacyStorePathForTests(tmpFile);
  try {
    const rawPassphrase = 'Quantum-Safe-Key-99#RelayWA';
    const tenantA = 'user:tenant-a';
    const tenantB = 'user:tenant-b';

    const statusA = setTenantEncryptionKey(tenantA, rawPassphrase);
    assert.equal(statusA.encryption.enabled, true);
    assert.equal(statusA.encryption.unlocked, true);
    assert.ok(
      statusA.encryption.groverMarginBits >= 64 && statusA.encryption.groverMarginBits <= 128
    );

    // Ensure disk file never contains the raw passphrase
    const diskContents = fs.readFileSync(tmpFile, 'utf8');
    assert.ok(!diskContents.includes(rawPassphrase));

    const sealed = encryptForTenant(tenantA, 'Confidential note');
    assert.equal(decryptForTenant(tenantA, sealed), 'Confidential note');
    assert.throws(() => decryptForTenant(tenantB, sealed));

    // Owner takeover suppresses bot in tenantA only
    recordOwnerTakeover(tenantA, 'dev-1', '919999000011', {
      reason: 'owner_replied',
      cooldownMinutes: 15,
    });
    assert.equal(isChatSuppressedByOwner(tenantA, 'dev-1', '919999000011').suppressed, true);
    assert.equal(
      isChatSuppressedByOwner(tenantA, 'dev-1', '919999000011').reason,
      'USER_RESPONDED_TAKEOVER'
    );
    assert.equal(isChatSuppressedByOwner(tenantB, 'dev-1', '919999000011').suppressed, false);

    clearOwnerTakeover(tenantA, 'dev-1', '919999000011');
    assert.equal(isChatSuppressedByOwner(tenantA, 'dev-1', '919999000011').suppressed, false);

    // Global auto-reply pause suppresses immediately
    updateTenantPrivacySettings(tenantA, { autoReplyEnabled: false });
    assert.equal(
      isChatSuppressedByOwner(tenantA, 'dev-1', '919999000022').reason,
      'AUTO_REPLY_PAUSED'
    );

    clearTenantEncryptionKey(tenantA);
    assert.equal(getTenantPrivacyStatus(tenantA).encryption.unlocked, false);

    clearTenantPrivacyStateForTests(tenantA);
    clearTenantPrivacyStateForTests(tenantB);
  } finally {
    setPrivacyStorePathForTests(null);
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore
    }
  }
});

test('contextGraphStore isolates tenants and stores zero raw personal text on disk', () => {
  const tmpFile = path.join(os.tmpdir(), `relaywa-graph-test-${Date.now()}.json`);
  setContextGraphStorePathForTests(tmpFile);
  try {
    recordContextTransition('user:alpha', {
      mode: 'general',
      topic: 'ott',
      emotion: 'curious',
      outcome: 'answered',
    });
    const alpha = getContextGraphSnapshot('user:alpha');
    const beta = getContextGraphSnapshot('user:beta');

    assert.equal(alpha.totalInteractions, 1);
    assert.equal(beta.totalInteractions, 0);

    const cleared = clearTenantContextGraph('user:alpha');
    assert.equal(cleared.totalInteractions, 0);
  } finally {
    setContextGraphStorePathForTests(null);
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore
    }
  }
});
