package com.kinetik.app;

import android.app.ActivityOptions;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;

/**
 * Native Android alarm persistence and exact recurrence scheduler using AlarmManager.setAlarmClock().
 * Persists alarms in Device Protected Storage (API 24+) so schedules survive app closure,
 * force-stop recovery, updates, timezone changes, and device reboots (even during Direct Boot).
 */
public final class AlarmScheduler {
    public static final String PREFS_NAME = "kinetik_native_alarms_v1";
    private static final String AUDIO_DIR_NAME = "alarm_audio";
    private static final String KEY_ALARMS_JSON = "alarms_json";
    private static final String KEY_SNOOZES_JSON = "snoozes_json";
    private static final String KEY_PENDING_UPDATES = "pending_updates_json";
    private static final String KEY_SCHEDULED_IDS = "scheduled_request_codes";
    private static final String KEY_SCHEDULED_KEYS = "scheduled_alarm_keys";
    public static final String ACTION_ALARM_TRIGGER = "com.kinetik.app.ACTION_ALARM_TRIGGER";
    public static final String EXTRA_ALARM_ID = "alarm_id";
    public static final String EXTRA_ALARM_JSON = "alarm_json";
    public static final String EXTRA_IS_SNOOZE = "is_snooze";
    public static final String EXTRA_IS_TEST = "is_test";
    public static final String EXTRA_SCHEDULE_HANDLED = "schedule_handled";
    private static final long MS_PER_DAY = 86_400_000L;

    private AlarmScheduler() {
    }

    public static SharedPreferences getPrefs(Context context) {
        Context storageCtx = context.getApplicationContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            Context dpCtx = storageCtx.createDeviceProtectedStorageContext();
            if (dpCtx != null) {
                storageCtx = dpCtx;
            }
        }
        return storageCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static File getAudioDir(Context context) {
        Context storageCtx = context.getApplicationContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            Context dpCtx = storageCtx.createDeviceProtectedStorageContext();
            if (dpCtx != null) {
                storageCtx = dpCtx;
            }
        }
        File dir = new File(storageCtx.getFilesDir(), AUDIO_DIR_NAME);
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    public static String sanitizeAudioKey(String key) {
        if (key == null) return "";
        String cleaned = key.trim().replaceAll("[^a-zA-Z0-9_-]", "_");
        if (cleaned.length() > 96) cleaned = cleaned.substring(0, 96);
        return cleaned;
    }

    private static String extensionForAudio(String fileName, String mimeType) {
        String lowerName = fileName == null ? "" : fileName.toLowerCase(Locale.US);
        String[] allowed = new String[]{".mp3", ".wav", ".m4a", ".ogg", ".aac", ".flac", ".opus", ".webm"};
        for (String ext : allowed) {
            if (lowerName.endsWith(ext)) return ext;
        }
        String lowerMime = mimeType == null ? "" : mimeType.toLowerCase(Locale.US);
        if (lowerMime.contains("wav")) return ".wav";
        if (lowerMime.contains("ogg")) return ".ogg";
        if (lowerMime.contains("mp4") || lowerMime.contains("m4a")) return ".m4a";
        if (lowerMime.contains("aac")) return ".aac";
        if (lowerMime.contains("flac")) return ".flac";
        if (lowerMime.contains("webm")) return ".webm";
        if (lowerMime.contains("opus")) return ".opus";
        return ".mp3";
    }

    public static boolean saveCustomAudioFile(
            Context context,
            String key,
            String fileName,
            String mimeType,
            String base64Data
    ) {
        String safeKey = sanitizeAudioKey(key);
        if (safeKey.isEmpty() || base64Data == null || base64Data.isEmpty()) return false;
        File tempFile = null;
        try {
            String cleanB64 = base64Data;
            int commaIdx = cleanB64.indexOf(',');
            if (cleanB64.startsWith("data:") && commaIdx >= 0) {
                cleanB64 = cleanB64.substring(commaIdx + 1);
            }
            byte[] bytes = Base64.decode(cleanB64, Base64.DEFAULT);
            if (bytes == null || bytes.length == 0) return false;

            File dir = getAudioDir(context);
            deleteCustomAudioFile(context, safeKey);
            String ext = extensionForAudio(fileName, mimeType);
            File target = new File(dir, safeKey + ext);
            tempFile = new File(dir, safeKey + ext + ".tmp");

            FileOutputStream fos = new FileOutputStream(tempFile);
            try {
                fos.write(bytes);
                fos.flush();
            } finally {
                fos.close();
            }
            if (!tempFile.renameTo(target)) {
                FileOutputStream directOut = new FileOutputStream(target);
                try {
                    directOut.write(bytes);
                    directOut.flush();
                } finally {
                    directOut.close();
                }
                tempFile.delete();
            }
            return target.exists() && target.length() > 0;
        } catch (Exception ignored) {
            if (tempFile != null && tempFile.exists()) {
                tempFile.delete();
            }
            return false;
        }
    }

    public static File findCustomAudioFile(Context context, String key) {
        String safeKey = sanitizeAudioKey(key);
        if (safeKey.isEmpty()) return null;
        try {
            File dir = getAudioDir(context);
            File[] files = dir.listFiles();
            if (files == null) return null;
            String prefix = safeKey + ".";
            for (File f : files) {
                if (f != null && f.isFile() && f.length() > 0
                        && f.getName().startsWith(prefix)
                        && !f.getName().endsWith(".tmp")) {
                    return f;
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    public static boolean hasCustomAudioFile(Context context, String key) {
        return findCustomAudioFile(context, key) != null;
    }

    public static boolean deleteCustomAudioFile(Context context, String key) {
        String safeKey = sanitizeAudioKey(key);
        if (safeKey.isEmpty()) return false;
        boolean deletedAny = false;
        try {
            File dir = getAudioDir(context);
            File[] files = dir.listFiles();
            if (files != null) {
                String prefix = safeKey + ".";
                for (File f : files) {
                    if (f != null && f.getName().startsWith(prefix)) {
                        if (f.delete()) deletedAny = true;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return deletedAny;
    }

    public static JSONArray loadAlarms(Context context) {
        String raw = getPrefs(context).getString(KEY_ALARMS_JSON, "[]");
        try {
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static void saveAlarms(Context context, JSONArray alarms) {
        getPrefs(context).edit().putString(KEY_ALARMS_JSON, alarms.toString()).commit();
    }

    public static JSONObject findAlarmById(Context context, String alarmId) {
        if (alarmId == null || alarmId.isEmpty()) return null;
        JSONArray alarms = loadAlarms(context);
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj != null && alarmId.equals(obj.optString("id"))) {
                return obj;
            }
        }
        return null;
    }

    public static void recordPendingUpdate(Context context, JSONObject update) {
        SharedPreferences prefs = getPrefs(context);
        JSONArray list;
        try {
            list = new JSONArray(prefs.getString(KEY_PENDING_UPDATES, "[]"));
        } catch (Exception e) {
            list = new JSONArray();
        }
        list.put(update);
        prefs.edit().putString(KEY_PENDING_UPDATES, list.toString()).commit();
    }

    public static JSONArray consumePendingUpdates(Context context) {
        SharedPreferences prefs = getPrefs(context);
        String raw = prefs.getString(KEY_PENDING_UPDATES, "[]");
        prefs.edit().putString(KEY_PENDING_UPDATES, "[]").commit();
        try {
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static boolean canScheduleExactAlarms(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    public static boolean isIgnoringBatteryOptimizations(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    public static boolean canDrawOverlays(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            return Settings.canDrawOverlays(context);
        } catch (Exception e) {
            return false;
        }
    }

    public static int requestCodeForAlarm(String alarmId, boolean isSnooze) {
        int base = alarmId == null ? 0 : alarmId.hashCode();
        int positive = base & 0x3FFFFFFF;
        return isSnooze ? (positive | 0x40000000) : positive;
    }

    private static Uri buildAlarmDataUri(String alarmId, boolean isSnooze) {
        String safeId = Uri.encode(alarmId == null ? "alarm" : alarmId);
        return Uri.parse("kinetik://alarm/" + safeId + (isSnooze ? "/snooze" : ""));
    }

    private static String scheduledEntryKey(String alarmId, boolean isSnooze) {
        return (isSnooze ? "S:" : "A:") + (alarmId == null ? "" : alarmId);
    }

    private static PendingIntent buildBroadcastTriggerPendingIntent(
            Context context,
            JSONObject alarm,
            String alarmId,
            boolean isSnooze,
            int flags
    ) {
        Intent intent = new Intent(context, AlarmTriggerReceiver.class);
        intent.setPackage(context.getPackageName());
        intent.setAction(ACTION_ALARM_TRIGGER);
        intent.setData(buildAlarmDataUri(alarmId, isSnooze));
        intent.addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
        intent.putExtra(EXTRA_ALARM_ID, alarmId);
        intent.putExtra(EXTRA_IS_SNOOZE, isSnooze);
        if (alarm != null) {
            intent.putExtra(EXTRA_ALARM_JSON, alarm.toString());
        }
        int reqCode = requestCodeForAlarm(alarmId, isSnooze);
        int piFlags = flags;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, reqCode, intent, piFlags);
    }

    private static PendingIntent buildActivityTriggerPendingIntent(
            Context context,
            JSONObject alarm,
            String alarmId,
            boolean isSnooze,
            boolean isTest,
            boolean scheduleHandled,
            int flags
    ) {
        Intent intent = new Intent(context, AlarmRingingActivity.class);
        intent.setPackage(context.getPackageName());
        intent.setAction(ACTION_ALARM_TRIGGER);
        intent.setData(buildAlarmDataUri(alarmId, isSnooze));
        intent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_NO_USER_ACTION
        );
        intent.putExtra(EXTRA_ALARM_ID, alarmId);
        intent.putExtra(EXTRA_IS_SNOOZE, isSnooze);
        intent.putExtra(EXTRA_IS_TEST, isTest);
        intent.putExtra(EXTRA_SCHEDULE_HANDLED, scheduleHandled);
        if (alarm != null) {
            intent.putExtra(EXTRA_ALARM_JSON, alarm.toString());
        }
        int reqCode = requestCodeForAlarm(alarmId, isSnooze);
        int piFlags = flags;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, reqCode, intent, piFlags);
    }

    private static PendingIntent buildLegacyBroadcastPendingIntent(Context context, String alarmId, boolean isSnooze, int flags) {
        Intent intent = new Intent(context, AlarmTriggerReceiver.class);
        intent.setAction(ACTION_ALARM_TRIGGER);
        if (alarmId != null) {
            intent.putExtra(EXTRA_ALARM_ID, alarmId);
            intent.putExtra(EXTRA_IS_SNOOZE, isSnooze);
        }
        int reqCode = requestCodeForAlarm(alarmId, isSnooze);
        int piFlags = flags;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, reqCode, intent, piFlags);
    }

    private static PendingIntent buildShowIntent(Context context, String alarmId) {
        Intent showIntent = new Intent(context, MainActivity.class);
        showIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, requestCodeForAlarm(alarmId, false), showIntent, piFlags);
    }

    private static void cancelSingleScheduledEntry(AlarmManager am, Context context, String alarmId, boolean isSnooze) {
        if (am == null || alarmId == null || alarmId.isEmpty()) return;
        try {
            PendingIntent bcPi = buildBroadcastTriggerPendingIntent(context, null, alarmId, isSnooze, PendingIntent.FLAG_NO_CREATE);
            if (bcPi != null) {
                am.cancel(bcPi);
                bcPi.cancel();
            }
        } catch (Exception ignored) {
        }
        try {
            PendingIntent actPi = buildActivityTriggerPendingIntent(context, null, alarmId, isSnooze, false, false, PendingIntent.FLAG_NO_CREATE);
            if (actPi != null) {
                am.cancel(actPi);
                actPi.cancel();
            }
        } catch (Exception ignored) {
        }
        try {
            PendingIntent legacyPi = buildLegacyBroadcastPendingIntent(context, alarmId, isSnooze, PendingIntent.FLAG_NO_CREATE);
            if (legacyPi != null) {
                am.cancel(legacyPi);
                legacyPi.cancel();
            }
        } catch (Exception ignored) {
        }
    }

    private static JSONObject loadSnoozes(Context context) {
        String raw = getPrefs(context).getString(KEY_SNOOZES_JSON, "{}");
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static void saveSnoozes(Context context, JSONObject snoozes) {
        getPrefs(context).edit().putString(KEY_SNOOZES_JSON, snoozes.toString()).commit();
    }

    public static void clearSnooze(Context context, String alarmId) {
        if (context == null || alarmId == null || alarmId.isEmpty()) return;
        JSONObject snoozes = loadSnoozes(context);
        if (snoozes.has(alarmId)) {
            snoozes.remove(alarmId);
            saveSnoozes(context, snoozes);
        }
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            cancelSingleScheduledEntry(am, context, alarmId, true);
        }
    }

    public static void cancelAlarm(Context context, String alarmId) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null || alarmId == null) return;
        cancelSingleScheduledEntry(am, context, alarmId, false);
        clearSnooze(context, alarmId);
    }

    private static void cancelLegacyBroadcasts(AlarmManager am, Context context) {
        if (am == null) return;
        SharedPreferences prefs = getPrefs(context);
        Set<String> prevIds = prefs.getStringSet(KEY_SCHEDULED_IDS, Collections.emptySet());
        if (prevIds == null || prevIds.isEmpty()) return;
        for (String codeStr : prevIds) {
            try {
                int reqCode = Integer.parseInt(codeStr);
                Intent intent = new Intent(context, AlarmTriggerReceiver.class);
                intent.setAction(ACTION_ALARM_TRIGGER);
                int piFlags = PendingIntent.FLAG_NO_CREATE;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    piFlags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent pi = PendingIntent.getBroadcast(context, reqCode, intent, piFlags);
                if (pi != null) {
                    am.cancel(pi);
                    pi.cancel();
                }
            } catch (Exception ignored) {
            }
        }
        prefs.edit().remove(KEY_SCHEDULED_IDS).commit();
    }

    private static void cancelPreviousScheduledKeys(AlarmManager am, Context context, boolean includeSnoozes) {
        SharedPreferences prefs = getPrefs(context);
        Set<String> prevKeys = prefs.getStringSet(KEY_SCHEDULED_KEYS, Collections.emptySet());
        Set<String> retained = new HashSet<>();
        if (am != null && prevKeys != null) {
            for (String entry : prevKeys) {
                if (entry == null || entry.length() < 3) continue;
                boolean isSnooze = entry.startsWith("S:");
                String alarmId = entry.substring(2);
                if (isSnooze && !includeSnoozes) {
                    retained.add(entry);
                    continue;
                }
                cancelSingleScheduledEntry(am, context, alarmId, isSnooze);
            }
        }
        prefs.edit().putStringSet(KEY_SCHEDULED_KEYS, retained).commit();
    }

    public static void cancelAllScheduled(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            cancelLegacyBroadcasts(am, context);
            cancelPreviousScheduledKeys(am, context, true);
        }
        saveSnoozes(context, new JSONObject());
    }

    public static void scheduleSnooze(Context context, JSONObject alarm, int minutes) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null || alarm == null) return;
        String alarmId = alarm.optString("id");
        if (alarmId.isEmpty()) return;

        long triggerAtMs = System.currentTimeMillis() + Math.max(1, minutes) * 60_000L;
        PendingIntent pi = buildBroadcastTriggerPendingIntent(context, alarm, alarmId, true, PendingIntent.FLAG_UPDATE_CURRENT);
        scheduleExactClock(context, am, triggerAtMs, alarmId, pi);

        JSONObject snoozes = loadSnoozes(context);
        try {
            snoozes.put(alarmId, triggerAtMs);
            saveSnoozes(context, snoozes);
        } catch (Exception ignored) {
        }
        saveScheduledKey(context, scheduledEntryKey(alarmId, true));
    }

    private static void saveScheduledKey(Context context, String key) {
        SharedPreferences prefs = getPrefs(context);
        Set<String> current = new HashSet<>(prefs.getStringSet(KEY_SCHEDULED_KEYS, Collections.emptySet()));
        current.add(key);
        prefs.edit().putStringSet(KEY_SCHEDULED_KEYS, current).commit();
    }

    private static void scheduleExactClock(
            Context context,
            AlarmManager am,
            long triggerAtMs,
            String alarmId,
            PendingIntent pi
    ) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
                AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(
                        triggerAtMs,
                        buildShowIntent(context, alarmId)
                );
                am.setAlarmClock(info, pi);
                return;
            }
        } catch (SecurityException ignored) {
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                return;
            }
        } catch (SecurityException ignored) {
        } catch (Exception ignored) {
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            }
        } catch (Exception ignored) {
        }
    }

    /**
     * Reconciles all enabled alarms AND unexpired persisted snoozes in AlarmManager
     * (safe to call on sync, reboot, Direct Boot, unlock, update, or clock change).
     */
    public static int rescheduleAll(Context context) {
        return rescheduleAllInternal(context, null);
    }

    private static int rescheduleAllInternal(Context context, String justFiredAlarmId) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return 0;

        // Clean up any pre-update broadcast alarms and prior activity/broadcast schedules
        cancelLegacyBroadcasts(am, context);
        cancelPreviousScheduledKeys(am, context, true);

        JSONArray alarms = loadAlarms(context);
        long nowMs = System.currentTimeMillis();
        Set<String> nextKeys = new HashSet<>();
        int scheduledCount = 0;

        for (int i = 0; i < alarms.length(); i++) {
            JSONObject alarm = alarms.optJSONObject(i);
            if (alarm == null || !alarm.optBoolean("enabled", false)) continue;
            String id = alarm.optString("id");
            if (id.isEmpty()) continue;

            // If an OEM wakes the device a few hundred ms early for this alarm,
            // advance past the current minute so it does not immediately double-fire.
            long refNowMs = (justFiredAlarmId != null && justFiredAlarmId.equals(id))
                    ? nowMs + 65_000L
                    : nowMs;
            long nextTriggerMs = computeNextTriggerMs(alarm, refNowMs);
            if (nextTriggerMs <= refNowMs) continue;

            PendingIntent pi = buildBroadcastTriggerPendingIntent(context, alarm, id, false, PendingIntent.FLAG_UPDATE_CURRENT);
            scheduleExactClock(context, am, nextTriggerMs, id, pi);
            nextKeys.add(scheduledEntryKey(id, false));
            scheduledCount++;
        }

        // Re-register any persisted snoozes that haven't fired yet (survives device reboot!)
        JSONObject snoozes = loadSnoozes(context);
        JSONObject retainedSnoozes = new JSONObject();
        JSONArray snoozeNames = snoozes.names();
        if (snoozeNames != null) {
            for (int i = 0; i < snoozeNames.length(); i++) {
                String alarmId = snoozeNames.optString(i, null);
                if (alarmId == null || alarmId.isEmpty()) continue;
                long triggerAtMs = snoozes.optLong(alarmId, -1L);
                if (triggerAtMs <= nowMs) continue;
                JSONObject alarm = findAlarmById(context, alarmId);
                if (alarm == null) continue;
                PendingIntent snoozePi = buildBroadcastTriggerPendingIntent(context, alarm, alarmId, true, PendingIntent.FLAG_UPDATE_CURRENT);
                scheduleExactClock(context, am, triggerAtMs, alarmId, snoozePi);
                nextKeys.add(scheduledEntryKey(alarmId, true));
                try {
                    retainedSnoozes.put(alarmId, triggerAtMs);
                } catch (Exception ignored) {
                }
            }
        }
        saveSnoozes(context, retainedSnoozes);
        getPrefs(context).edit().putStringSet(KEY_SCHEDULED_KEYS, nextKeys).commit();
        return scheduledCount;
    }

    public static long getSoonestTriggerMs(Context context) {
        JSONArray alarms = loadAlarms(context);
        long nowMs = System.currentTimeMillis();
        long best = -1L;
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject alarm = alarms.optJSONObject(i);
            if (alarm == null || !alarm.optBoolean("enabled", false)) continue;
            long trigger = computeNextTriggerMs(alarm, nowMs);
            if (trigger > nowMs && (best < 0 || trigger < best)) {
                best = trigger;
            }
        }
        JSONObject snoozes = loadSnoozes(context);
        JSONArray snoozeNames = snoozes.names();
        if (snoozeNames != null) {
            for (int i = 0; i < snoozeNames.length(); i++) {
                String alarmId = snoozeNames.optString(i, null);
                if (alarmId == null || alarmId.isEmpty()) continue;
                long trigger = snoozes.optLong(alarmId, -1L);
                if (trigger > nowMs && (best < 0 || trigger < best)) {
                    best = trigger;
                }
            }
        }
        return best;
    }

    public static void handleAlarmDismissed(Context context, String alarmId) {
        if (alarmId == null || alarmId.isEmpty()) return;
        clearSnooze(context, alarmId);

        JSONArray alarms = loadAlarms(context);
        JSONArray nextList = new JSONArray();
        String todayYmd = formatLocalYmd(Calendar.getInstance());
        boolean changed = false;

        for (int i = 0; i < alarms.length(); i++) {
            JSONObject alarm = alarms.optJSONObject(i);
            if (alarm == null) continue;
            if (!alarmId.equals(alarm.optString("id"))) {
                nextList.put(alarm);
                continue;
            }
            changed = true;
            boolean autoDelete = alarm.optBoolean("autoDeleteAfterUse", false);
            if (autoDelete) {
                try {
                    JSONObject upd = new JSONObject();
                    upd.put("id", alarmId);
                    upd.put("action", "delete");
                    upd.put("dateYmd", todayYmd);
                    recordPendingUpdate(context, upd);
                } catch (Exception ignored) {
                }
                continue;
            }
            int nextCount = alarm.optInt("firedCount", 0) + 1;
            String preset = alarm.optString("recurrencePreset", "daily");
            JSONObject adv = alarm.optJSONObject("advancedRecurrence");
            boolean reachedCount = false;
            if ("advanced".equals(preset) && adv != null && "count".equals(adv.optString("endType"))) {
                int maxCount = adv.optInt("endCount", 0);
                if (maxCount > 0 && nextCount >= maxCount) {
                    reachedCount = true;
                }
            }
            boolean shouldDisable = "once".equals(preset) || reachedCount;
            try {
                alarm.put("firedCount", nextCount);
                alarm.put("lastFiredDate", todayYmd);
                if (shouldDisable) alarm.put("enabled", false);

                JSONObject upd = new JSONObject();
                upd.put("id", alarmId);
                upd.put("action", "fired");
                upd.put("firedCount", nextCount);
                upd.put("lastFiredDate", todayYmd);
                upd.put("disabled", shouldDisable);
                recordPendingUpdate(context, upd);
            } catch (Exception ignored) {
            }
            nextList.put(alarm);
        }

        if (changed) {
            saveAlarms(context, nextList);
        }
        rescheduleAll(context);
    }

    /**
     * Wakes the screen, starts audio/vibration immediately, and opens AlarmRingingActivity
     * directly with zero notification. Uses MODE_BACKGROUND_ACTIVITY_START_ALLOWED on
     * Android 14+ so OEM/BAL policies never block the lock-screen UI.
     */
    public static void launchAlarmRinging(Context context, JSONObject alarm, boolean isTest, boolean isSnooze) {
        if (context == null || alarm == null) return;
        AlarmPlayer.cancelLegacyNotification(context);
        String alarmId = alarm.optString("id", isTest ? "test" : "alarm");
        if (!isTest) {
            if (isSnooze) {
                clearSnooze(context, alarmId);
            } else {
                rescheduleAllInternal(context, alarmId);
            }
        }
        AlarmPlayer.wakeScreen(context);
        AlarmPlayer.start(context, alarm);

        boolean launched = tryLaunchRingingActivity(context, alarm, alarmId, isSnooze, isTest);

        // If Android BAL/OEM rules prevented AlarmRingingActivity from appearing within 450ms,
        // retry launching it and show the floating overlay fallback if overlay permission is granted.
        final Context appCtx = context.getApplicationContext();
        final JSONObject alarmSnapshot = alarm;
        final boolean wasLaunched = launched;
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (!AlarmPlayer.isRunning()) return;
            if (AlarmRingingActivity.isVisible()) return;
            if (!wasLaunched) {
                tryLaunchRingingActivity(appCtx, alarmSnapshot, alarmId, isSnooze, isTest);
            }
            if (canDrawOverlays(appCtx)) {
                AlarmOverlay.show(appCtx, alarmSnapshot, isTest, isSnooze);
            }
        }, wasLaunched ? 450L : 50L);
    }

    private static boolean tryLaunchRingingActivity(
            Context context,
            JSONObject alarm,
            String alarmId,
            boolean isSnooze,
            boolean isTest
    ) {
        try {
            PendingIntent activityPi = buildActivityTriggerPendingIntent(
                    context,
                    alarm,
                    alarmId,
                    isSnooze,
                    isTest,
                    true,
                    PendingIntent.FLAG_UPDATE_CURRENT
            );
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                Bundle opts = ActivityOptions.makeBasic()
                        .setPendingIntentBackgroundActivityStartMode(
                                ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                        )
                        .toBundle();
                activityPi.send(context, 0, null, null, null, null, opts);
            } else {
                activityPi.send();
            }
            return true;
        } catch (Exception ignored) {
        }

        try {
            Intent fullScreen = new Intent(context, AlarmRingingActivity.class);
            fullScreen.setPackage(context.getPackageName());
            fullScreen.setAction(ACTION_ALARM_TRIGGER);
            fullScreen.setData(buildAlarmDataUri(alarmId, isSnooze));
            fullScreen.addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
                            | Intent.FLAG_ACTIVITY_NO_USER_ACTION
            );
            fullScreen.putExtra(EXTRA_ALARM_ID, alarmId);
            fullScreen.putExtra(EXTRA_ALARM_JSON, alarm.toString());
            fullScreen.putExtra(EXTRA_IS_TEST, isTest);
            fullScreen.putExtra(EXTRA_IS_SNOOZE, isSnooze);
            fullScreen.putExtra(EXTRA_SCHEDULE_HANDLED, true);
            context.startActivity(fullScreen);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static void startAlarmService(Context context, JSONObject alarm, boolean isTest) {
        launchAlarmRinging(context, alarm, isTest, false);
    }

    public static void stopAlarmService(Context context) {
        AlarmPlayer.stop();
        AlarmOverlay.dismiss();
        AlarmRingingActivity.finishIfOpen();
        if (context != null) {
            AlarmPlayer.cancelLegacyNotification(context);
        }
    }

    // ---- DST-safe recurrence engine mirroring src/lib/alarmSchedule.ts ----

    private static int[] parseYmd(String ymd) {
        if (ymd == null || ymd.length() != 10 || ymd.charAt(4) != '-' || ymd.charAt(7) != '-') {
            return null;
        }
        try {
            int y = Integer.parseInt(ymd.substring(0, 4));
            int m = Integer.parseInt(ymd.substring(5, 7));
            int d = Integer.parseInt(ymd.substring(8, 10));
            if (m < 1 || m > 12 || d < 1 || d > 31) return null;
            return new int[]{y, m, d};
        } catch (Exception e) {
            return null;
        }
    }

    private static int[] parseTime(String time) {
        if (time == null || !time.contains(":")) return new int[]{7, 0};
        String[] parts = time.trim().split(":");
        try {
            int h = Math.min(23, Math.max(0, Integer.parseInt(parts[0])));
            int min = Math.min(59, Math.max(0, Integer.parseInt(parts[1])));
            return new int[]{h, min};
        } catch (Exception e) {
            return new int[]{7, 0};
        }
    }

    private static long floorDiv(long x, long y) {
        long r = x / y;
        if ((x ^ y) < 0 && (r * y != x)) {
            r--;
        }
        return r;
    }

    private static long ymdToDayNumber(int[] ymd) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.setTimeInMillis(0);
        cal.set(Calendar.YEAR, ymd[0]);
        cal.set(Calendar.MONTH, ymd[1] - 1);
        cal.set(Calendar.DAY_OF_MONTH, ymd[2]);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return floorDiv(cal.getTimeInMillis(), MS_PER_DAY);
    }

    private static int[] dayNumberToYmd(long dayNum) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.setTimeInMillis(dayNum * MS_PER_DAY);
        return new int[]{
                cal.get(Calendar.YEAR),
                cal.get(Calendar.MONTH) + 1,
                cal.get(Calendar.DAY_OF_MONTH)
        };
    }

    private static String formatYmd(int[] ymd) {
        return String.format(Locale.US, "%04d-%02d-%02d", ymd[0], ymd[1], ymd[2]);
    }

    private static String formatLocalYmd(Calendar cal) {
        return String.format(
                Locale.US,
                "%04d-%02d-%02d",
                cal.get(Calendar.YEAR),
                cal.get(Calendar.MONTH) + 1,
                cal.get(Calendar.DAY_OF_MONTH)
        );
    }

    /** Returns JS weekday: 0=Sun .. 6=Sat. */
    private static int getJsWeekday(int[] ymd) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.setTimeInMillis(0);
        cal.set(Calendar.YEAR, ymd[0]);
        cal.set(Calendar.MONTH, ymd[1] - 1);
        cal.set(Calendar.DAY_OF_MONTH, ymd[2]);
        int javaDay = cal.get(Calendar.DAY_OF_WEEK); // 1=Sun..7=Sat
        return javaDay - 1;
    }

    private static long getIsoWeekStartDayNum(int[] ymd) {
        long dayNum = ymdToDayNumber(ymd);
        int jsDay = getJsWeekday(ymd);
        int offsetFromMon = (jsDay + 6) % 7;
        return dayNum - offsetFromMon;
    }

    private static int daysInMonth(int year, int month1Based) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.setTimeInMillis(0);
        cal.set(Calendar.YEAR, year);
        cal.set(Calendar.MONTH, month1Based - 1);
        cal.set(Calendar.DAY_OF_MONTH, 1);
        return cal.getActualMaximum(Calendar.DAY_OF_MONTH);
    }

    private static Set<String> loadSkippedDates(JSONObject alarm) {
        Set<String> set = new HashSet<>();
        JSONArray arr = alarm.optJSONArray("skippedDates");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String d = arr.optString(i, null);
                if (d != null && !d.isEmpty()) set.add(d);
            }
        }
        return set;
    }

    private static List<Integer> loadDaysOfWeek(JSONObject adv, int fallbackJsDay) {
        List<Integer> list = new ArrayList<>();
        if (adv != null) {
            JSONArray arr = adv.optJSONArray("daysOfWeek");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    int d = arr.optInt(i, -1);
                    if (d >= 0 && d <= 6 && !list.contains(d)) {
                        list.add(d);
                    }
                }
            }
        }
        if (list.isEmpty()) list.add(fallbackJsDay);
        return list;
    }

    public static boolean isActiveOnYmd(JSONObject alarm, int[] target, Set<String> skipped) {
        String targetStr = formatYmd(target);
        if (skipped.contains(targetStr)) return false;

        int[] anchor = parseYmd(alarm.optString("startDate", targetStr));
        if (anchor == null) anchor = target;

        long diff = ymdToDayNumber(target) - ymdToDayNumber(anchor);
        if (diff < 0) return false;

        String preset = alarm.optString("recurrencePreset", "daily");
        JSONObject adv = alarm.optJSONObject("advancedRecurrence");

        if ("advanced".equals(preset) && adv != null) {
            String endType = adv.optString("endType", "never");
            if ("until".equals(endType)) {
                String endDate = adv.optString("endDate", "");
                if (parseYmd(endDate) != null && targetStr.compareTo(endDate) > 0) {
                    return false;
                }
            }
            if ("count".equals(endType)) {
                int endCount = adv.optInt("endCount", 0);
                if (endCount > 0 && alarm.optInt("firedCount", 0) >= endCount) {
                    return false;
                }
            }
        }

        if ("once".equals(preset)) return diff == 0;
        if ("daily".equals(preset)) return true;

        int jsDay = getJsWeekday(target);
        if ("weekdays".equals(preset)) return jsDay >= 1 && jsDay <= 5;
        if ("weekends".equals(preset)) return jsDay == 0 || jsDay == 6;

        // Advanced recurrence
        if (adv == null) return diff == 0;
        int interval = Math.max(1, adv.optInt("interval", 1));
        String unit = adv.optString("unit", "weeks");

        if ("days".equals(unit)) {
            return diff % interval == 0;
        }
        if ("weeks".equals(unit)) {
            long targetWeekStart = getIsoWeekStartDayNum(target);
            long anchorWeekStart = getIsoWeekStartDayNum(anchor);
            long weekDiff = floorDiv(targetWeekStart - anchorWeekStart, 7L);
            if (weekDiff < 0 || weekDiff % interval != 0) return false;
            List<Integer> selectedDays = loadDaysOfWeek(adv, getJsWeekday(anchor));
            return selectedDays.contains(jsDay);
        }
        if ("months".equals(unit)) {
            int monthDiff = (target[0] - anchor[0]) * 12 + (target[1] - anchor[1]);
            if (monthDiff < 0 || monthDiff % interval != 0) return false;
            String monthMode = adv.optString("monthMode", "dayOfMonth");
            if ("weekdayOfMonth".equals(monthMode)) {
                int anchorWeekday = getJsWeekday(anchor);
                int anchorOrdinal = (anchor[2] - 1) / 7 + 1;
                boolean anchorIsLast = anchor[2] + 7 > daysInMonth(anchor[0], anchor[1]);
                int targetWeekday = getJsWeekday(target);
                int targetOrdinal = (target[2] - 1) / 7 + 1;
                boolean targetIsLast = target[2] + 7 > daysInMonth(target[0], target[1]);
                if (targetWeekday != anchorWeekday) return false;
                if (anchorOrdinal == 5 || anchorIsLast) {
                    return targetOrdinal == anchorOrdinal || (anchorIsLast && targetIsLast);
                }
                return targetOrdinal == anchorOrdinal;
            }
            int expectedDay = Math.min(anchor[2], daysInMonth(target[0], target[1]));
            return target[2] == expectedDay;
        }

        // years
        int yearDiff = target[0] - anchor[0];
        if (yearDiff < 0 || yearDiff % interval != 0) return false;
        if (target[1] != anchor[1]) return false;
        int expectedDay = Math.min(anchor[2], daysInMonth(target[0], target[1]));
        return target[2] == expectedDay;
    }

    public static long computeNextTriggerMs(JSONObject alarm, long nowMs) {
        if (!alarm.optBoolean("enabled", false)) return -1L;
        int[] hhmm = parseTime(alarm.optString("time", "07:00"));
        Set<String> skipped = loadSkippedDates(alarm);

        Calendar nowCal = Calendar.getInstance();
        nowCal.setTimeInMillis(nowMs);
        int[] todayYmd = new int[]{
                nowCal.get(Calendar.YEAR),
                nowCal.get(Calendar.MONTH) + 1,
                nowCal.get(Calendar.DAY_OF_MONTH)
        };
        long todayNum = ymdToDayNumber(todayYmd);

        String preset = alarm.optString("recurrencePreset", "daily");
        if ("once".equals(preset)) {
            int[] startYmd = parseYmd(alarm.optString("startDate", formatYmd(todayYmd)));
            if (startYmd == null) startYmd = todayYmd;
            if (skipped.contains(formatYmd(startYmd))) return -1L;
            long trigger = toLocalTimestamp(startYmd, hhmm[0], hhmm[1]);
            return trigger > nowMs ? trigger : -1L;
        }

        JSONObject adv = alarm.optJSONObject("advancedRecurrence");
        if ("advanced".equals(preset) && adv != null && "count".equals(adv.optString("endType"))) {
            int maxCount = adv.optInt("endCount", 0);
            if (maxCount > 0 && alarm.optInt("firedCount", 0) >= maxCount) return -1L;
        }

        int[] startYmd = parseYmd(alarm.optString("startDate", ""));
        long startNum = todayNum;
        if (startYmd != null) {
            long anchorNum = ymdToDayNumber(startYmd);
            if (anchorNum > startNum) startNum = anchorNum;
        }

        long endLimitNum = Long.MAX_VALUE;
        if ("advanced".equals(preset) && adv != null && "until".equals(adv.optString("endType"))) {
            int[] endYmd = parseYmd(adv.optString("endDate", ""));
            if (endYmd != null) endLimitNum = ymdToDayNumber(endYmd);
        }

        int maxSearchDays = ("advanced".equals(preset) && adv != null && "years".equals(adv.optString("unit")))
                ? Math.max(3660, adv.optInt("interval", 1) * 366 * 3)
                : 1460;

        for (int offset = 0; offset <= maxSearchDays; offset++) {
            long candidateNum = startNum + offset;
            if (candidateNum > endLimitNum) break;
            int[] candidateYmd = dayNumberToYmd(candidateNum);
            if (!isActiveOnYmd(alarm, candidateYmd, skipped)) continue;
            long trigger = toLocalTimestamp(candidateYmd, hhmm[0], hhmm[1]);
            if (trigger > nowMs) return trigger;
        }

        return -1L;
    }

    private static long toLocalTimestamp(int[] ymd, int hour, int minute) {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.YEAR, ymd[0]);
        cal.set(Calendar.MONTH, ymd[1] - 1);
        cal.set(Calendar.DAY_OF_MONTH, ymd[2]);
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }
}
