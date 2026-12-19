import test from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceRecord } from './db';
import { redactChannelConfig } from '../src/lib/channelHelpers';
import {
  extractOwnerPhoneFromDeviceJid,
  syncDeviceListWithGowa,
  syncSingleDeviceWithGowa,
} from './services/gowaStatusSync';

function makeDevice(overrides: Partial<DeviceRecord> = {}): DeviceRecord {
  return {
    id: 'dev-uuid-1',
    user_id: 'user-uuid-1',
    gowa_device_id: 'support-01aae6',
    channel_type: 'WHATSAPP_GOWA',
    channel_summary: redactChannelConfig({}),
    phone_number: null,
    connection_status: 'QR_READY',
    bot_active: true,
    welcome_message: '',
    system_prompt: '',
    keyword_rules: [],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('extractOwnerPhoneFromDeviceJid extracts phone digits cleanly from standard and companion JIDs', () => {
  assert.equal(extractOwnerPhoneFromDeviceJid('919674222014:12@s.whatsapp.net'), '919674222014');
  assert.equal(extractOwnerPhoneFromDeviceJid('919674222014@s.whatsapp.net'), '919674222014');
  assert.equal(extractOwnerPhoneFromDeviceJid('123456789012@lid'), null);
  assert.equal(extractOwnerPhoneFromDeviceJid(undefined), null);
});

test('syncSingleDeviceWithGowa promotes QR_READY to CONNECTED with phone when GOWA reports live connection', async () => {
  const updates: Array<{ id: string; status: string; phone: string | null }> = [];
  const updated = await syncSingleDeviceWithGowa(makeDevice(), {
    gowaEnabled: true,
    checkStatus: async () => ({ status: 'CONNECTED', phone_number: '919674222014' }),
    updateConnection: async (id, status, phone) => {
      updates.push({ id, status, phone });
    },
  });

  assert.equal(updated.connection_status, 'CONNECTED');
  assert.equal(updated.phone_number, '919674222014');
  assert.deepEqual(updates, [{ id: 'dev-uuid-1', status: 'CONNECTED', phone: '919674222014' }]);
});

test('syncSingleDeviceWithGowa preserves CONNECTED DB state when GOWA status endpoint experiences transient failure', async () => {
  let updateCalls = 0;
  const connectedDevice = makeDevice({ connection_status: 'CONNECTED', phone_number: '919674222014' });
  const result = await syncSingleDeviceWithGowa(connectedDevice, {
    gowaEnabled: true,
    checkStatus: async () => {
      throw new Error('503 upstream proxy timeout');
    },
    updateConnection: async () => {
      updateCalls += 1;
    },
  });

  assert.equal(result.connection_status, 'CONNECTED');
  assert.equal(result.phone_number, '919674222014');
  assert.equal(updateCalls, 0);
});

test('syncSingleDeviceWithGowa skips DB update when status and phone already match GOWA status', async () => {
  let updateCalls = 0;
  const connectedDevice = makeDevice({ connection_status: 'CONNECTED', phone_number: '919674222014' });
  const result = await syncSingleDeviceWithGowa(connectedDevice, {
    gowaEnabled: true,
    checkStatus: async () => ({ status: 'CONNECTED', phone_number: '919674222014' }),
    updateConnection: async () => {
      updateCalls += 1;
    },
  });

  assert.equal(result.connection_status, 'CONNECTED');
  assert.equal(updateCalls, 0);
});

test('syncDeviceListWithGowa reconciles WhatsApp devices and leaves non-WhatsApp channels untouched', async () => {
  const updates: string[] = [];
  const list = [
    makeDevice({ id: 'wa-1', gowa_device_id: 'wa-one', connection_status: 'QR_READY' }),
    makeDevice({
      id: 'wa-2',
      gowa_device_id: 'wa-two',
      connection_status: 'CONNECTED',
      phone_number: '919999999999',
    }),
    makeDevice({
      id: 'tg-1',
      gowa_device_id: 'tg-bot',
      channel_type: 'TELEGRAM',
      connection_status: 'CONNECTED',
    }),
  ];

  const synced = await syncDeviceListWithGowa(list, {
    gowaEnabled: true,
    checkStatus: async (gowaId) => {
      if (gowaId === 'wa-one') return { status: 'CONNECTED', phone_number: '919876543210' };
      return { status: 'QR_READY', phone_number: null };
    },
    updateConnection: async (id, status) => {
      updates.push(`${id}:${status}`);
    },
  });

  assert.equal(synced[0].connection_status, 'CONNECTED');
  assert.equal(synced[0].phone_number, '919876543210');
  assert.equal(synced[1].connection_status, 'QR_READY');
  assert.equal(synced[1].phone_number, '919999999999');
  assert.equal(synced[2].connection_status, 'CONNECTED');
  assert.deepEqual(updates, ['wa-1:CONNECTED', 'wa-2:QR_READY']);
});

test('syncSingleDeviceWithGowa clears stale phone_number and triggers onUnlinked when GOWA reports DISCONNECTED', async () => {
  const updates: Array<{ id: string; status: string; phone: string | null }> = [];
  const unlinkedIds: string[] = [];
  const connected = makeDevice({
    id: 'wa-disc',
    gowa_device_id: 'wa-session-old',
    connection_status: 'CONNECTED',
    phone_number: '919888877777',
  });

  const synced = await syncSingleDeviceWithGowa(connected, {
    gowaEnabled: true,
    checkStatus: async () => ({ status: 'DISCONNECTED', phone_number: null, unlinked: true }),
    updateConnection: async (id, status, phone) => {
      updates.push({ id, status, phone });
    },
    onUnlinked: (gowaId) => {
      unlinkedIds.push(gowaId);
    },
  });

  assert.equal(synced.connection_status, 'DISCONNECTED');
  assert.equal(synced.phone_number, null);
  assert.deepEqual(updates, [{ id: 'wa-disc', status: 'DISCONNECTED', phone: null }]);
  assert.deepEqual(unlinkedIds, ['wa-session-old']);
});

