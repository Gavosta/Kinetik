import { Capacitor, registerPlugin } from '@capacitor/core';
import type { SmartAlarm } from '../types';

export interface NativeAlarmStatus {
  isNative: boolean;
  canScheduleExactAlarms: boolean;
  notificationPermissionGranted: boolean;
  batteryOptimizationIgnored: boolean;
  fullScreenIntentAllowed: boolean;
  scheduledCount: number;
  nextTriggerMs: number;
  ringing: boolean;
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
  testNativeAlarm(payload: { alarm: SmartAlarm }): Promise<NativeAlarmStatus>;
  stopRinging(): Promise<NativeAlarmStatus>;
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

export async function testNativeAlarm(alarm: SmartAlarm): Promise<boolean> {
  if (!isNativeAndroidAlarm()) return false;
  try {
    await nativeAlarmPlugin.testNativeAlarm({ alarm });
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
