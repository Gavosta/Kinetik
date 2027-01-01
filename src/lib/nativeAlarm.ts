import { Capacitor, registerPlugin } from '@capacitor/core';
import type { SmartAlarm } from '../types';
import { getCustomAlarmAudioBase64 } from './cardioAlarm';

export interface NativeAlarmStatus {
  isNative: boolean;
  canScheduleExactAlarms: boolean;
  notificationPermissionGranted: boolean;
  batteryOptimizationIgnored: boolean;
  fullScreenIntentAllowed: boolean;
  overlayPermissionAllowed?: boolean;
  scheduledCount: number;
  nextTriggerMs: number;
  ringing: boolean;
  ringingAlarmId?: string | null;
  ringingAlarm?: SmartAlarm | null;
}

export interface NativeAlarmPendingUpdate {
  id: string;
  action: 'fired' | 'delete';
  firedCount?: number;
  lastFiredDate?: string;
  dateYmd?: string;
  disabled?: boolean;
}

interface KinetikAlarmPlugin {
  getStatus(): Promise<NativeAlarmStatus>;
  syncAlarms(payload: { alarms: SmartAlarm[] }): Promise<NativeAlarmStatus>;
  ackPendingUpdates(): Promise<{ updates: NativeAlarmPendingUpdate[] }>;
  requestNotificationPermission(): Promise<NativeAlarmStatus>;
  requestExactAlarmPermission(): Promise<NativeAlarmStatus>;
  requestFullScreenIntentPermission(): Promise<NativeAlarmStatus>;
  requestIgnoreBatteryOptimizations(): Promise<NativeAlarmStatus>;
  requestOverlayPermission(): Promise<NativeAlarmStatus>;
  testNativeAlarm(payload: { alarm: SmartAlarm }): Promise<NativeAlarmStatus>;
  triggerAlarm(payload: { alarm: SmartAlarm }): Promise<NativeAlarmStatus>;
  stopRinging(): Promise<NativeAlarmStatus>;
  snoozeAlarm(payload: { alarmId: string; minutes: number }): Promise<NativeAlarmStatus>;
  dismissAlarm(payload: { alarmId: string }): Promise<NativeAlarmStatus>;
  saveCustomAudio(payload: {
    key: string;
    fileName: string;
    mimeType: string;
    base64: string;
  }): Promise<{ saved: boolean }>;
  deleteCustomAudio(payload: { key: string }): Promise<{ deleted: boolean }>;
  hasCustomAudio(payload: { key: string }): Promise<{ exists: boolean }>;
}

const nativeAlarmPlugin = registerPlugin<KinetikAlarmPlugin>('KinetikAlarm');

export function isNativeAndroidAlarm(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function getNativeAlarmStatus(): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.getStatus();
  } catch {
    return null;
  }
}

export async function syncAlarmsToNative(alarms: SmartAlarm[]): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.syncAlarms({ alarms });
  } catch {
    return null;
  }
}

export async function ackNativeAlarmUpdates(): Promise<NativeAlarmPendingUpdate[]> {
  if (!isNativeAndroidAlarm()) return [];
  try {
    const res = await nativeAlarmPlugin.ackPendingUpdates();
    return Array.isArray(res?.updates) ? res.updates : [];
  } catch {
    return [];
  }
}

export async function requestNativeAlarmNotificationPermission(): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.requestNotificationPermission();
  } catch {
    return null;
  }
}

export async function requestExactAlarmPermission(): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.requestExactAlarmPermission();
  } catch {
    return null;
  }
}

export async function requestFullScreenIntentPermission(): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.requestFullScreenIntentPermission();
  } catch {
    return null;
  }
}

export async function requestNativeAlarmBatteryOpt(): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.requestIgnoreBatteryOptimizations();
  } catch {
    return null;
  }
}

export async function requestOverlayPermission(): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.requestOverlayPermission();
  } catch {
    return null;
  }
}

export async function testNativeAlarm(alarm: SmartAlarm): Promise<boolean> {
  if (!isNativeAndroidAlarm()) return false;
  try {
    await nativeAlarmPlugin.testNativeAlarm({ alarm });
    return true;
  } catch {
    return false;
  }
}

export async function triggerNativeAlarm(alarm: SmartAlarm): Promise<boolean> {
  if (!isNativeAndroidAlarm()) return false;
  try {
    await nativeAlarmPlugin.triggerAlarm({ alarm });
    return true;
  } catch {
    return false;
  }
}

export async function stopNativeAlarm(): Promise<void> {
  if (!isNativeAndroidAlarm()) return;
  try {
    await nativeAlarmPlugin.stopRinging();
  } catch {
    // ignore
  }
}

export async function snoozeNativeAlarm(alarmId: string, minutes: number): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.snoozeAlarm({ alarmId, minutes });
  } catch {
    return null;
  }
}

export async function dismissNativeAlarm(alarmId: string): Promise<NativeAlarmStatus | null> {
  if (!isNativeAndroidAlarm()) return null;
  try {
    return await nativeAlarmPlugin.dismissAlarm({ alarmId });
  } catch {
    return null;
  }
}

export async function saveNativeAlarmAudio(
  key: string,
  fileName: string,
  mimeType: string,
  base64: string
): Promise<boolean> {
  if (!isNativeAndroidAlarm() || !key || !base64) return false;
  try {
    const res = await nativeAlarmPlugin.saveCustomAudio({ key, fileName, mimeType, base64 });
    return Boolean(res?.saved);
  } catch {
    return false;
  }
}

export async function deleteNativeAlarmAudio(key: string): Promise<void> {
  if (!isNativeAndroidAlarm() || !key) return;
  try {
    await nativeAlarmPlugin.deleteCustomAudio({ key });
  } catch {
    // ignore
  }
}

export async function hasNativeAlarmAudio(key: string): Promise<boolean> {
  if (!isNativeAndroidAlarm() || !key) return false;
  try {
    const res = await nativeAlarmPlugin.hasCustomAudio({ key });
    return Boolean(res?.exists);
  } catch {
    return false;
  }
}

/** Ensures a custom audio stored in IndexedDB is mirrored to native Android Device Protected Storage. */
export async function syncCustomAudioKeyToNative(
  storageKey: string = 'custom_alarm',
  force = false
): Promise<boolean> {
  if (!isNativeAndroidAlarm() || !storageKey) return false;
  try {
    if (!force) {
      const exists = await hasNativeAlarmAudio(storageKey);
      if (exists) return true;
    }
    const payload = await getCustomAlarmAudioBase64(storageKey);
    if (!payload) return false;
    return await saveNativeAlarmAudio(storageKey, payload.name, payload.mimeType, payload.base64);
  } catch {
    return false;
  }
}

/** Applies any native alarm changes recorded while the app was closed (fired counts, auto-delete, once-disable). */
export function applyNativeAlarmUpdates(
  alarms: SmartAlarm[],
  updates: NativeAlarmPendingUpdate[]
): { alarms: SmartAlarm[]; changed: boolean } {
  if (!updates || updates.length === 0) return { alarms, changed: false };
  const deletedIds = new Set<string>();
  const latestFiredById = new Map<string, NativeAlarmPendingUpdate>();

  for (const upd of updates) {
    if (!upd || !upd.id) continue;
    if (upd.action === 'delete') {
      deletedIds.add(upd.id);
    } else if (upd.action === 'fired') {
      const prev = latestFiredById.get(upd.id);
      if (!prev || (upd.firedCount ?? 0) >= (prev.firedCount ?? 0)) {
        latestFiredById.set(upd.id, upd);
      }
    }
  }

  let changed = false;
  const nowIso = new Date().toISOString();
  const nextAlarms = alarms
    .filter((alarm) => {
      if (deletedIds.has(alarm.id)) {
        changed = true;
        return false;
      }
      return true;
    })
    .map((alarm) => {
      const fired = latestFiredById.get(alarm.id);
      if (!fired) return alarm;
      const nextCount = Math.max(alarm.firedCount || 0, fired.firedCount ?? alarm.firedCount ?? 0);
      const nextEnabled = fired.disabled ? false : alarm.enabled;
      const nextLastDate = fired.lastFiredDate ?? alarm.lastFiredDate;
      if (
        nextCount !== alarm.firedCount ||
        nextEnabled !== alarm.enabled ||
        nextLastDate !== alarm.lastFiredDate
      ) {
        changed = true;
        return {
          ...alarm,
          firedCount: nextCount,
          enabled: nextEnabled,
          lastFiredDate: nextLastDate,
          updatedAt: nowIso,
        };
      }
      return alarm;
    });

  return { alarms: nextAlarms, changed };
}
