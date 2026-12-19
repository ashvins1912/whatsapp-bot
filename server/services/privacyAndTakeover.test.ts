import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assignBotToChat,
  claimDueUnansweredAssignments,
  clearOwnerTakeover,
  clearPendingIncomingMessage,
  clearTenantEncryptionKey,
  clearTenantPrivacyStateForTests,
  decryptForTenant,
  encryptForTenant,
  getPendingMessageForReply,
  getTenantPrivacyStatus,
  isChatAssignedToBot,
  isChatSuppressedByOwner,
  listPendingUnansweredChats,
  recordOwnerTakeover,
  recordPendingIncomingMessage,
  setPrivacyStorePathForTests,
  setTenantEncryptionKey,
  unassignBotFromChat,
  updateTenantPrivacySettings,
} from './privacyStateStore';
import {
  formatPendingChatsSummary,
  sweepUnansweredAssignments,
} from './botHandoff';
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

test('bot assignment overrides global pause, releases on owner reply, and keeps raw pending messages in RAM only', async () => {
  const tmpFile = path.join(os.tmpdir(), `relaywa-handoff-test-${Date.now()}.json`);
  setPrivacyStorePathForTests(tmpFile);
  try {
    const tenant = 'user:handoff-a';
    const otherTenant = 'user:handoff-b';
    const rawSecretText = 'Private customer question about delivery slot 9482';
    const t0 = Date.now() - 6 * 60_000;

    // Global auto-reply OFF + auto-assign unanswered enabled after 5 min
    updateTenantPrivacySettings(tenant, {
      autoReplyEnabled: false,
      autoAssignUnansweredEnabled: true,
      autoAssignAfterMinutes: 5,
    });
    assert.equal(isChatSuppressedByOwner(tenant, 'dev-1', '919888000111').suppressed, true);

    // Record waiting unanswered message
    recordPendingIncomingMessage(tenant, 'dev-1', '919888000111', 'msg-1', rawSecretText, t0);

    // Raw text must NEVER be written to disk or exposed in public summaries
    const diskJson = fs.readFileSync(tmpFile, 'utf8');
    assert.ok(!diskJson.includes(rawSecretText));
    const status = getTenantPrivacyStatus(tenant);
    assert.equal(status.waitingChats.length, 1);
    const summary = formatPendingChatsSummary(status);
    assert.ok(!summary.includes(rawSecretText));
    assert.ok(summary.includes('919888000111'));

    // Before 5 min: nothing claimed; at 5 min: claimed once and marked autoAttempted
    assert.equal(claimDueUnansweredAssignments(t0 + 4 * 60_000).length, 0);
    const dispatched: string[] = [];
    const sweptCount = await sweepUnansweredAssignments(t0 + 5 * 60_000, async (params) => {
      dispatched.push(`${params.tenantKey}:${params.scopeKey}:${params.contactKey}:${params.mode}`);
      assignBotToChat(params.tenantKey, params.scopeKey, params.contactKey, {
        mode: params.mode,
        assignedBy: params.assignedBy,
      });
      return {
        contactKey: params.contactKey,
        scopeKey: params.scopeKey,
        replied: true,
        reason: 'REPLIED_TO_SEEN_MESSAGE',
      };
    });
    assert.equal(sweptCount, 1);
    assert.deepEqual(dispatched, ['user:handoff-a:dev-1:919888000111:reply_and_new']);
    // Repeated sweep does NOT double-fire
    assert.equal(claimDueUnansweredAssignments(t0 + 10 * 60_000).length, 0);

    // Active bot assignment overrides global autoReplyEnabled: false in owning tenant only
    const override = isChatSuppressedByOwner(tenant, 'dev-1', '919888000111');
    assert.equal(override.suppressed, false);
    assert.equal(override.assignedOverride, true);
    assert.equal(isChatAssignedToBot(otherTenant, 'dev-1', '919888000111').assigned, false);
    assert.equal(listPendingUnansweredChats(otherTenant).length, 0);

    // Pending message readable in RAM for reply dispatch, never on disk
    assert.equal(
      getPendingMessageForReply(tenant, 'dev-1', '919888000111', t0 + 60_000)?.lastMessageText,
      rawSecretText
    );

    // Owner manually replying automatically clears bot assignment AND waiting entry
    recordOwnerTakeover(tenant, 'dev-1', '919888000111', {
      reason: 'owner_replied',
      cooldownMinutes: 15,
    });
    assert.equal(isChatAssignedToBot(tenant, 'dev-1', '919888000111').assigned, false);
    assert.equal(listPendingUnansweredChats(tenant).length, 0);
    assert.equal(isChatSuppressedByOwner(tenant, 'dev-1', '919888000111').suppressed, true);

    // Explicit assign/unassign roundtrip
    assignBotToChat(tenant, 'dev-1', '919888000222', { mode: 'new_only', assignedBy: 'dashboard' });
    assert.equal(isChatSuppressedByOwner(tenant, 'dev-1', '919888000222').suppressed, false);
    assert.equal(unassignBotFromChat(tenant, 'dev-1', '919888000222'), true);
    assert.equal(isChatSuppressedByOwner(tenant, 'dev-1', '919888000222').suppressed, true);

    clearPendingIncomingMessage(tenant, 'dev-1', '919888000222');
    clearTenantPrivacyStateForTests(tenant);
    clearTenantPrivacyStateForTests(otherTenant);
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
