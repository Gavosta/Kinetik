package com.kinetik.app;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;

import org.json.JSONObject;

/**
 * Legacy compatibility shim retained so existing manifest entries remain valid.
 * Alarm ringing now runs notification-free via AlarmRingingActivity + AlarmPlayer.
 */
public class AlarmForegroundService extends Service {
    public static final String ACTION_START = "com.kinetik.app.ALARM_START";
    public static final String ACTION_STOP = "com.kinetik.app.ALARM_STOP";

    public static boolean isRunning() {
        return AlarmPlayer.isRunning();
    }

    public static String getActiveAlarmId() {
        return AlarmPlayer.getActiveAlarmId();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        AlarmPlayer.cancelLegacyNotification(this);
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            AlarmPlayer.stop();
            stopSelf();
            return START_NOT_STICKY;
        }

        String alarmJson = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_JSON);
        boolean isTest = intent.getBooleanExtra(AlarmScheduler.EXTRA_IS_TEST, false);
        JSONObject alarm = null;
        try {
            if (alarmJson != null) alarm = new JSONObject(alarmJson);
        } catch (Exception ignored) {
        }
        if (alarm != null) {
            AlarmScheduler.launchAlarmRinging(this, alarm, isTest, false);
        }
        stopSelf();
        return START_NOT_STICKY;
    }
}
