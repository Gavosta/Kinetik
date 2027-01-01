package com.kinetik.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Re-registers every enabled Kinetik alarm in AlarmManager after:
 * - device reboot (BOOT_COMPLETED / LOCKED_BOOT_COMPLETED)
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
                        || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                        || Intent.ACTION_TIME_CHANGED.equals(action)
                        || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
                        || "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED".equals(action);

        if (!shouldReschedule) return;
        try {
            AlarmScheduler.rescheduleAll(context);
        } catch (Exception ignored) {
        }
    }
}
