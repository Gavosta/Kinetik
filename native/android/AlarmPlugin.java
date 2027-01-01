package com.kinetik.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Capacitor 7 bridge exposing native Android AlarmManager.setAlarmClock() scheduling,
 * boot persistence, permission management, lock-screen playback, and dismissal sync.
 */
@CapacitorPlugin(
        name = "KinetikAlarm",
        permissions = {
                @Permission(
                        alias = "notifications",
                        strings = {Manifest.permission.POST_NOTIFICATIONS}
                )
        }
)
public class AlarmPlugin extends Plugin {
    @Override
    public void load() {
        super.load();
        Context ctx = getContext();
        if (ctx != null) {
            try {
                AlarmPlayer.cancelLegacyNotification(ctx);
                AlarmScheduler.rescheduleAll(ctx);
            } catch (Exception ignored) {
            }
        }
    }

    private boolean hasNotificationPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean canUseFullScreenIntent(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.canUseFullScreenIntent();
    }

    private JSObject buildStatusObject(Context ctx, int scheduledCount) {
        JSObject out = new JSObject();
        out.put("isNative", true);
        out.put("canScheduleExactAlarms", AlarmScheduler.canScheduleExactAlarms(ctx));
        out.put("notificationPermissionGranted", hasNotificationPermission(ctx));
        out.put("batteryOptimizationIgnored", AlarmScheduler.isIgnoringBatteryOptimizations(ctx));
        out.put("fullScreenIntentAllowed", canUseFullScreenIntent(ctx));
        out.put("overlayPermissionAllowed", AlarmScheduler.canDrawOverlays(ctx));
        out.put("scheduledCount", scheduledCount);
        out.put("nextTriggerMs", AlarmScheduler.getSoonestTriggerMs(ctx));
        boolean isRinging = AlarmPlayer.isRunning();
        out.put("ringing", isRinging);
        if (isRinging) {
            String activeId = AlarmPlayer.getActiveAlarmId();
            if (activeId != null && !activeId.isEmpty()) {
                out.put("ringingAlarmId", activeId);
            }
            String activeJson = AlarmPlayer.getActiveAlarmJson();
            if (activeJson != null && !activeJson.isEmpty()) {
                try {
                    out.put("ringingAlarm", new JSObject(activeJson));
                } catch (Exception ignored) {
                }
            }
        }
        return out;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context ctx = getContext();
        JSONArray alarms = AlarmScheduler.loadAlarms(ctx);
        int active = 0;
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj != null && obj.optBoolean("enabled", false)) active++;
        }
        call.resolve(buildStatusObject(ctx, active));
    }

    @PluginMethod
    public void syncAlarms(PluginCall call) {
        Context ctx = getContext();
        JSArray alarmsArg = call.getArray("alarms");
        JSONArray toSave = new JSONArray();
        if (alarmsArg != null) {
            for (int i = 0; i < alarmsArg.length(); i++) {
                JSONObject obj = alarmsArg.optJSONObject(i);
                if (obj != null) toSave.put(obj);
            }
        }
        AlarmScheduler.saveAlarms(ctx, toSave);
        int scheduled = AlarmScheduler.rescheduleAll(ctx);
        call.resolve(buildStatusObject(ctx, scheduled));
    }

    @PluginMethod
    public void ackPendingUpdates(PluginCall call) {
        Context ctx = getContext();
        JSONArray updates = AlarmScheduler.consumePendingUpdates(ctx);
        JSObject res = new JSObject();
        res.put("updates", updates);
        call.resolve(res);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Context ctx = getContext();
        if (hasNotificationPermission(ctx) || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve(buildStatusObject(ctx, AlarmScheduler.rescheduleAll(ctx)));
            return;
        }
        requestPermissionForAlias("notifications", call, "onNotificationPermResult");
    }

    @PermissionCallback
    private void onNotificationPermResult(PluginCall call) {
        Context ctx = getContext();
        call.resolve(buildStatusObject(ctx, AlarmScheduler.rescheduleAll(ctx)));
    }

    @PluginMethod
    public void requestExactAlarmPermission(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !AlarmScheduler.canScheduleExactAlarms(ctx)) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    fallback.setData(Uri.parse("package:" + ctx.getPackageName()));
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                } catch (Exception ignored) {
                }
            }
        }
        call.resolve(buildStatusObject(ctx, AlarmScheduler.rescheduleAll(ctx)));
    }

    @PluginMethod
    public void requestFullScreenIntentPermission(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && !canUseFullScreenIntent(ctx)) {
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    fallback.setData(Uri.parse("package:" + ctx.getPackageName()));
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                } catch (Exception ignored) {
                }
            }
        }
        call.resolve(buildStatusObject(ctx, AlarmScheduler.rescheduleAll(ctx)));
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !AlarmScheduler.isIgnoringBatteryOptimizations(ctx)) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                } catch (Exception ignored) {
                }
            }
        }
        call.resolve(buildStatusObject(ctx, AlarmScheduler.rescheduleAll(ctx)));
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !AlarmScheduler.canDrawOverlays(ctx)) {
            try {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    fallback.setData(Uri.parse("package:" + ctx.getPackageName()));
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                } catch (Exception ignored) {
                }
            }
        }
        call.resolve(buildStatusObject(ctx, AlarmScheduler.rescheduleAll(ctx)));
    }

    @PluginMethod
    public void testNativeAlarm(PluginCall call) {
        Context ctx = getContext();
        JSObject alarmObj = call.getObject("alarm");
        if (alarmObj == null) {
            call.reject("Paramètre alarm manquant");
            return;
        }
        AlarmScheduler.launchAlarmRinging(ctx, alarmObj, true, false);
        call.resolve(buildStatusObject(ctx, AlarmScheduler.rescheduleAll(ctx)));
    }

    @PluginMethod
    public void triggerAlarm(PluginCall call) {
        Context ctx = getContext();
        JSObject alarmObj = call.getObject("alarm");
        if (alarmObj == null) {
            call.reject("Paramètre alarm manquant");
            return;
        }
        AlarmScheduler.launchAlarmRinging(ctx, alarmObj, false, false);
        JSONArray alarms = AlarmScheduler.loadAlarms(ctx);
        int active = 0;
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj != null && obj.optBoolean("enabled", false)) active++;
        }
        call.resolve(buildStatusObject(ctx, active));
    }

    @PluginMethod
    public void stopRinging(PluginCall call) {
        Context ctx = getContext();
        AlarmScheduler.stopAlarmService(ctx);
        JSONArray alarms = AlarmScheduler.loadAlarms(ctx);
        int active = 0;
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj != null && obj.optBoolean("enabled", false)) active++;
        }
        call.resolve(buildStatusObject(ctx, active));
    }

    @PluginMethod
    public void snoozeAlarm(PluginCall call) {
        Context ctx = getContext();
        String alarmId = call.getString("alarmId", "");
        int minutes = Math.max(1, call.getInt("minutes", 10));
        String activeJson = AlarmPlayer.getActiveAlarmJson();
        AlarmScheduler.stopAlarmService(ctx);
        JSONObject alarm = (alarmId != null && !alarmId.isEmpty())
                ? AlarmScheduler.findAlarmById(ctx, alarmId)
                : null;
        if (alarm == null && activeJson != null && !activeJson.isEmpty()) {
            try {
                alarm = new JSONObject(activeJson);
            } catch (Exception ignored) {
            }
        }
        if (alarm != null) {
            AlarmScheduler.scheduleSnooze(ctx, alarm, minutes);
        }
        JSONArray alarms = AlarmScheduler.loadAlarms(ctx);
        int active = 0;
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj != null && obj.optBoolean("enabled", false)) active++;
        }
        call.resolve(buildStatusObject(ctx, active));
    }

    @PluginMethod
    public void dismissAlarm(PluginCall call) {
        Context ctx = getContext();
        String alarmId = call.getString("alarmId", "");
        if (alarmId == null || alarmId.isEmpty()) {
            alarmId = AlarmPlayer.getActiveAlarmId();
        }
        AlarmScheduler.stopAlarmService(ctx);
        if (alarmId != null && !alarmId.isEmpty()) {
            AlarmScheduler.handleAlarmDismissed(ctx, alarmId);
        }
        JSONArray alarms = AlarmScheduler.loadAlarms(ctx);
        int active = 0;
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj != null && obj.optBoolean("enabled", false)) active++;
        }
        call.resolve(buildStatusObject(ctx, active));
    }

    @PluginMethod
    public void saveCustomAudio(PluginCall call) {
        Context ctx = getContext();
        String key = call.getString("key", "");
        String fileName = call.getString("fileName", "alarm.mp3");
        String mimeType = call.getString("mimeType", "audio/mpeg");
        String base64 = call.getString("base64", "");
        if (key == null || key.trim().isEmpty() || base64 == null || base64.isEmpty()) {
            JSObject out = new JSObject();
            out.put("saved", false);
            call.resolve(out);
            return;
        }
        new Thread(() -> {
            boolean saved = AlarmScheduler.saveCustomAudioFile(ctx, key, fileName, mimeType, base64);
            JSObject out = new JSObject();
            out.put("saved", saved);
            call.resolve(out);
        }).start();
    }

    @PluginMethod
    public void deleteCustomAudio(PluginCall call) {
        Context ctx = getContext();
        String key = call.getString("key", "");
        boolean deleted = AlarmScheduler.deleteCustomAudioFile(ctx, key);
        JSObject out = new JSObject();
        out.put("deleted", deleted);
        call.resolve(out);
    }

    @PluginMethod
    public void hasCustomAudio(PluginCall call) {
        Context ctx = getContext();
        String key = call.getString("key", "");
        boolean exists = AlarmScheduler.hasCustomAudioFile(ctx, key);
        JSObject out = new JSObject();
        out.put("exists", exists);
        call.resolve(out);
    }
}
