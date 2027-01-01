package com.kinetik.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;

import org.json.JSONObject;

/**
 * Primary receiver for AlarmManager.setAlarmClock() broadcasts.
 * Acquires a wake lock, starts audio/vibration/screen-wake immediately via AlarmPlayer,
 * and opens AlarmRingingActivity over the lock screen without posting any notification.
 */
public class AlarmTriggerReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String alarmId = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_ID);
        String alarmJson = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_JSON);
        boolean isSnooze = intent.getBooleanExtra(AlarmScheduler.EXTRA_IS_SNOOZE, false);
        if ((alarmId == null || alarmId.isEmpty()) && (alarmJson == null || alarmJson.isEmpty())) {
            return;
        }

        PowerManager.WakeLock wakeLock = null;
        try {
            PowerManager pm = (PowerManager) context.getApplicationContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kinetik:alarm_trigger_wl");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(15_000L);
            }

            JSONObject alarm = null;
            if (alarmId != null && !alarmId.isEmpty()) {
                alarm = AlarmScheduler.findAlarmById(context, alarmId);
            }
            if (alarm == null && alarmJson != null && !alarmJson.isEmpty()) {
                try {
                    alarm = new JSONObject(alarmJson);
                } catch (Exception ignored) {
                }
            }
            if (alarm == null) return;
            if (!isSnooze && !alarm.optBoolean("enabled", false)) return;

            AlarmScheduler.launchAlarmRinging(context, alarm, false, isSnooze);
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
