package com.kinetik.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

/**
 * Receives exact triggers from AlarmManager.setAlarmClock().
 * Fires even when the app is completely closed, then launches AlarmForegroundService
 * and immediately schedules the next recurrence occurrence so future alarms never miss.
 */
public class AlarmTriggerReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String alarmId = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_ID);
        boolean isSnooze = intent.getBooleanExtra(AlarmScheduler.EXTRA_IS_SNOOZE, false);
        if (alarmId == null || alarmId.isEmpty()) return;

        JSONObject alarm = AlarmScheduler.findAlarmById(context, alarmId);
        if (alarm == null) return;
        if (!isSnooze && !alarm.optBoolean("enabled", false)) return;

        // Immediately schedule the next recurrence for repeating alarms before starting playback
        if (!isSnooze) {
            AlarmScheduler.rescheduleAll(context);
        }

        try {
            AlarmScheduler.startAlarmService(context, alarm, false);
        } catch (Exception ignored) {
        }
    }
}
