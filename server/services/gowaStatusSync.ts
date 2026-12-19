import type { DeviceRecord } from '../db';
import type { GowaDeviceStatusResult } from '../gowaClient';
import type { DeviceConnectionStatus } from '../../src/lib/quotaRules';

export interface GowaStatusSyncDeps {
  gowaEnabled: boolean;
  checkStatus: (
    gowaDeviceId: string,
    currentPhone: string | null
  ) => Promise<GowaDeviceStatusResult>;
  updateConnection: (
    deviceId: string,
    status: DeviceConnectionStatus,
    phoneNumber: string | null
  ) => Promise<void>;
  onUnlinked?: (gowaDeviceId: string) => void;
}

export function extractOwnerPhoneFromDeviceJid(deviceJid: unknown): string | null {
  if (typeof deviceJid !== 'string') return null;
  const match = /^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/i.exec(deviceJid.trim());
  return match ? match[1] : null;
}

export async function syncSingleDeviceWithGowa(
  device: DeviceRecord,
  deps: GowaStatusSyncDeps
): Promise<DeviceRecord> {
  if (!deps.gowaEnabled || device.channel_type !== 'WHATSAPP_GOWA') {
    return device;
  }

  try {
    const live = await deps.checkStatus(device.gowa_device_id, device.phone_number);
    const shouldUnlink = live.status === 'DISCONNECTED' || live.unlinked === true;
    const nextPhone = shouldUnlink ? null : live.phone_number ?? device.phone_number;
    const statusChanged = live.status !== device.connection_status;
    const phoneChanged = shouldUnlink
      ? device.phone_number !== null
      : Boolean(live.phone_number && live.phone_number !== device.phone_number);

    if (shouldUnlink) {
      deps.onUnlinked?.(device.gowa_device_id);
    }

    if (statusChanged || phoneChanged) {
      await deps.updateConnection(device.id, live.status, nextPhone);
      return {
        ...device,
        connection_status: live.status,
        phone_number: nextPhone,
      };
    }

    return device;
  } catch (err) {
    console.warn(
      `GOWA status sync preserved DB state for ${device.gowa_device_id}:`,
      err instanceof Error ? err.message : 'unknown error'
    );
    return device;
  }
}

export async function syncDeviceListWithGowa(
  devices: DeviceRecord[],
  deps: GowaStatusSyncDeps
): Promise<DeviceRecord[]> {
  if (!deps.gowaEnabled || devices.length === 0) {
    return devices;
  }

  return Promise.all(devices.map((device) => syncSingleDeviceWithGowa(device, deps)));
}
