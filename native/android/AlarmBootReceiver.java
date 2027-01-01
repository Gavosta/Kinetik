package com.kinetik.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;

/**
 * Re-registers every enabled Kinetik alarm and unexpired snooze in AlarmManager after:
 * - device reboot (BOOT_COMPLETED / LOCKED_BOOT_COMPLETED / QUICKBOOT_POWERON)
 * - user unlock after Direct Boot (USER_UNLOCKED)
 * - app update (MY_PACKAGE_REPLACED)
 * - system clock or timezone changes (TIME_SET / TIMEZONE_CHANGED)
 * - exact alarm permission grant (SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)
 */
public class AlarmBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (action == null) return;

        boolean shouldReschedule =
                Intent.ACTION_BOOT_COMPLETED.equals(action)
                        || "android.intent.action.LOCKED_BOOT_COMPLETED".equals(action)
                        || "android.intent.action.QUICKBOOT_POWERON".equals(action)
                        || "com.htc.intent.action.QUICKBOOT_POWERON".equals(action)
                        || "android.intent.action.USER_UNLOCKED".equals(action)
                        || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                        || Intent.ACTION_TIME_CHANGED.equals(action)
                        || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
                        || "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED".equals(action);

        if (!shouldReschedule) return;

        PowerManager.WakeLock wakeLock = null;
        try {
            PowerManager pm = (PowerManager) context.getApplicationContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kinetik:alarm_boot_wl");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(10_000L);
            }
            AlarmPlayer.cancelLegacyNotification(context);
            AlarmScheduler.rescheduleAll(context);
        } catch (Exception ignored) {
        } finally {
            if (wakeLock != null) {
                try {
                    if (wakeLock.isHeld()) wakeLock.release();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
