package com.kinetik.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.google.android.gms.location.ActivityRecognition;
import com.google.android.gms.location.ActivityTransition;
import com.google.android.gms.location.ActivityTransitionRequest;
import com.google.android.gms.location.DetectedActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Always-on, high-accuracy hardware foreground pedometer service for Kinetik.
 * - Never exposes pause/resume: stays active 24/7 with the screen off.
 * - Uses Sensor.TYPE_STEP_COUNTER (falling back to TYPE_STEP_DETECTOR) with a strict
 *   walking-bout confirmation gate and cadence bounds to reject vibrations, vehicle rides,
 *   and isolated phone handling/pickups.
 * - Persists daily totals in SharedPreferences, updates a single silent ongoing notification,
 *   and automatically rolls over at midnight into a queued record synced into both
 *   Podomètre and Cardio.
 */
public class PedometerForegroundService extends Service implements SensorEventListener {
    public static final String PREFS_NAME = "kinetik_native_pedometer";
    public static final String CHANNEL_ID = "kinetik_pedometer_channel";
    public static final String ROLLOVER_CHANNEL_ID = "kinetik_pedometer_rollover_channel";
    public static final int NOTIFICATION_ID = 4201;
    public static final int ROLLOVER_NOTIFICATION_ID = 4202;

    public static final String ACTION_START = "com.kinetik.app.PEDO_START";
    public static final String ACTION_RESET_TODAY = "com.kinetik.app.PEDO_RESET_TODAY";
    public static final String ACTION_REFRESH = "com.kinetik.app.PEDO_REFRESH";
    public static final String ACTION_MIDNIGHT_ROLLOVER = "com.kinetik.app.PEDO_MIDNIGHT_ROLLOVER";
    public static final String ACTION_CLEAR_TRANSIT = "com.kinetik.app.PEDO_CLEAR_TRANSIT";
    public static final String ACTION_VERIFY_TRANSIT = "com.kinetik.app.PEDO_VERIFY_TRANSIT";
    public static final String EXTRA_TRANSIT_TYPE = "transit_type";
    public static final String EXTRA_EVENT_ELAPSED_NS = "event_elapsed_ns";
    public static final String EXTRA_EVENT_WALL_MS = "event_wall_ms";

    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_DATE_YMD = "date_ymd";
    private static final String KEY_DAILY_STEPS = "daily_steps";
    private static final String KEY_ACTIVE_SEC = "active_sec";
    private static final String KEY_LAST_STEP_TS = "last_step_ts";
    private static final String KEY_BASELINE_RAW = "baseline_raw";
    private static final String KEY_LAST_RAW = "last_raw";
    private static final String KEY_LAST_RAW_TS = "last_raw_ts";
    private static final String KEY_LAST_RAW_EVENT_NS = "last_raw_event_ns";
    private static final String KEY_HAS_BASELINE = "has_baseline";
    private static final String KEY_DAILY_GOAL = "daily_goal";
    private static final String KEY_HEIGHT_CM = "height_cm";
    private static final String KEY_WEIGHT_KG = "weight_kg";
    private static final String KEY_STRIDE_M = "stride_m";
    private static final String KEY_IN_TRANSIT = "in_transit";
    private static final String KEY_TRANSIT_TYPE = "transit_type";
    private static final String KEY_TRANSIT_SINCE_MS = "transit_since_ms";
    private static final String KEY_TRANSIT_LAST_EVENT_MS = "transit_last_event_ms";
    private static final String KEY_TRANSIT_LAST_EVENT_NS = "transit_last_event_ns";
    private static final String KEY_TRANSIT_DISMISSED_UNTIL_MS = "transit_dismissed_until_ms";
    private static final String KEY_PENDING_ROLLOVERS = "pending_rollovers";
    private static final String KEY_LAST_ROLLED_DATE = "last_rolled_date";
    private static final String KEY_REJECTED_COUNT = "rejected_count";
    private static final int TRANSITION_PENDING_INTENT_CODE = 4210;
    private static final int MIDNIGHT_ALARM_CODE = 4211;
    private static final int CLEAR_TRANSIT_PENDING_INTENT_CODE = 103;

    // Anti-false-positive & anti-stuck transit detection constants
    private static final long TRANSIT_MAX_AGE_MS = 2L * 60L * 60L * 1000L;         // auto-clear after 2h without refresh
    private static final long TRANSIT_MAX_EVENT_DELAY_MS = 2L * 60L * 1000L;       // ignore delayed ENTER events > 2 min old
    private static final long TRANSIT_DISMISS_COOLDOWN_MS = 30L * 60L * 1000L;     // suppress re-trigger for 30 min after dismiss
    private static final long TRANSIT_VERIFY_DURATION_MS = 3200L;                  // 3.2s one-shot accelerometer motion check
    private static final int TRANSIT_VERIFY_MIN_SAMPLES = 5;
    private static final int TRANSIT_VERIFY_MAX_SAMPLES = 16;
    private static final double TRANSIT_VERIFY_STILL_STDDEV = 0.055;               // m/s^2 resting phone on bed/table
    private static final double TRANSIT_VERIFY_STILL_RANGE = 0.25;                 // m/s^2 peak-to-peak resting phone

    // Balanced hardware accuracy + strict anti-shake / anti-handling constants
    private static final int MIN_CONFIRM_STEPS = 6;            // catches genuine short walks while rejecting 1–5 bumps/pickups
    private static final int MIN_WAKE_BATCH_STEPS = 8;         // catches short screen-off walks while rejecting small Doze drifts
    private static final double MIN_CONFIRM_WINDOW_SEC = 2.5;  // rejects rapid hand-shaking bursts
    private static final double MIN_WALK_RATE_SPS = 0.65;      // ~39 steps/min floor
    private static final double MAX_WALK_RATE_SPS = 3.00;      // ~180 steps/min ceiling (strict anti-shake)
    private static final double MAX_WAKE_RATE_SPS = 2.80;      // ceiling average rate for Doze batches
    private static final long PENDING_IDLE_TIMEOUT_MS = 6000L; // 6s gap between pending events resets unconfirmed buffer
    private static final long BOUT_TIMEOUT_MS = 12000L;        // 12s stillness ends confirmed walking bout
    private static final long REALTIME_WINDOW_SEC = 20L;       // <=20s gaps use strict real-time cadence check
    private static final int MAX_WAKE_BATCH_STEPS = 4000;      // allows real 30–40 min screen-off walks in Doze
    private static final long SHAKE_WINDOW_MS = 3000L;         // rolling window for confirmed-bout anti-shake check
    private static final int MAX_STEPS_IN_SHAKE_WINDOW = 10;   // >10 steps in 3s (~200 spm) breaks bout & rejects
    private static final long DETECTOR_MIN_INTERVAL_MS = 340L; // ~176 spm ceiling
    private static final long DETECTOR_MAX_INTERVAL_MS = 1650L;
    private static final double DETECTOR_VARIANCE_RATIO = 0.32;
    private static final int DETECTOR_MAX_SHAKE_STRIKES = 3;

    public interface StepListener {
        void onStateChanged();
    }

    private static volatile boolean isRunning = false;
    private static volatile String activeSensorType = "none";
    private static volatile int pendingStepsBuffer = 0;
    private static volatile boolean walkingBoutConfirmed = false;
    private static volatile int transitCancelGen = 0;
    private static WeakReference<StepListener> listenerRef = new WeakReference<>(null);

    private SensorManager sensorManager;
    private Sensor stepSensor;
    private Sensor accelSensor;
    private boolean usingCounterSensor = false;
    private SharedPreferences prefs;

    // One-shot transit motion verification state (runs only when IN_VEHICLE / ON_BICYCLE ENTER arrives)
    private boolean transitVerifyActive = false;
    private String pendingTransitType = "none";
    private long pendingTransitEventNs = 0L;
    private long pendingTransitWallMs = 0L;
    private int pendingTransitGen = 0;
    private int transitSampleCount = 0;
    private double transitMagSum = 0.0;
    private double transitMagSqSum = 0.0;
    private double transitMagMin = Double.MAX_VALUE;
    private double transitMagMax = Double.MIN_VALUE;

    // Runtime gait-validation buffer (uses hardware event.timestamp ns when available)
    private long lastSensorEventMs = 0L;
    private long lastSensorEventNs = 0L;
    private long lastConfirmedStepMs = 0L;
    private long pendingStartMs = 0L;
    private long pendingStartNs = 0L;
    private long pendingLastMs = 0L;
    private long detectorLastCandidateMs = 0L;
    private int detectorShakeStrikes = 0;
    private final long[] detectorIntervals = new long[8];
    private int detectorIntervalCount = 0;

    // Rolling anti-shake ring buffer for confirmed step-counter bursts
    private static final int RECENT_BURST_CAP = 16;
    private final long[] recentBurstMs = new long[RECENT_BURST_CAP];
    private final int[] recentBurstDelta = new int[RECENT_BURST_CAP];
    private int recentBurstHead = 0;
    private int recentBurstCount = 0;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private long lastNotificationUpdateMs = 0L;
    private int lastNotificationSteps = -1;
    private int lastNotificationGoal = -1;
    private boolean lastNotificationTransit = false;
    private boolean lastNotificationCharging = false;
    private boolean dateReceiverRegistered = false;
    private boolean powerReceiverRegistered = false;
    private boolean midnightReceiverRegistered = false;
    private boolean activityTransitionsRegistered = false;
    private PendingIntent transitionPendingIntent;
    private PendingIntent midnightPendingIntent;

    // On-demand idle buffer expiration (runs ONLY when a buffer or bout is active — zero polling when still)
    private final Runnable expiryRunnable = new Runnable() {
        @Override
        public void run() {
            if (!isRunning) return;
            expireStaleGaitBuffers(System.currentTimeMillis());
            scheduleBufferExpiryIfNeeded();
        }
    };

    private final Runnable transitVerifyTimeoutRunnable = new Runnable() {
        @Override
        public void run() {
            finishTransitVerification();
        }
    };

    private final SensorEventListener transitAccelListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            if (!transitVerifyActive || event == null || event.values == null || event.values.length < 3) {
                return;
            }
            if (pendingTransitGen != transitCancelGen) {
                cancelTransitVerification();
                return;
            }
            double x = event.values[0];
            double y = event.values[1];
            double z = event.values[2];
            double mag = Math.sqrt(x * x + y * y + z * z);
            transitSampleCount += 1;
            transitMagSum += mag;
            transitMagSqSum += mag * mag;
            if (mag < transitMagMin) transitMagMin = mag;
            if (mag > transitMagMax) transitMagMax = mag;
            if (transitSampleCount >= TRANSIT_VERIFY_MAX_SAMPLES) {
                finishTransitVerification();
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {
        }
    };

    private final BroadcastReceiver dateReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String action = intent.getAction();
            if (Intent.ACTION_DATE_CHANGED.equals(action)
                    || Intent.ACTION_TIME_CHANGED.equals(action)
                    || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
                checkAndRolloverIfNeeded(true);
                scheduleMidnightRolloverAlarm();
                updateNotificationIfNeeded(true, null);
                notifyListener();
            }
        }
    };

    private final BroadcastReceiver powerReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String action = intent.getAction();
            if (Intent.ACTION_POWER_CONNECTED.equals(action)) {
                resetGaitRuntime();
                updateNotificationIfNeeded(true, Boolean.TRUE);
                notifyListener();
            } else if (Intent.ACTION_POWER_DISCONNECTED.equals(action)) {
                // Discard any unplugging/pickup movement right at disconnect
                resetGaitRuntime();
                updateNotificationIfNeeded(true, Boolean.FALSE);
                notifyListener();
            }
        }
    };

    private final BroadcastReceiver midnightReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            if (ACTION_MIDNIGHT_ROLLOVER.equals(intent.getAction())) {
                checkAndRolloverIfNeeded(true);
                scheduleMidnightRolloverAlarm();
                updateNotificationIfNeeded(true, null);
                notifyListener();
            }
        }
    };

    public static void setStepListener(@Nullable StepListener listener) {
        listenerRef = new WeakReference<>(listener);
    }

    public static boolean isServiceRunning() {
        return isRunning;
    }

    public static String getActiveSensorType() {
        return activeSensorType;
    }

    public static String getTodayYmd() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    public static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static boolean isHardwareSensorAvailable(Context context) {
        SensorManager sm = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        if (sm == null) return false;
        return sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null
                || sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) != null;
    }

    public static String detectSensorType(Context context) {
        SensorManager sm = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        if (sm == null) return "none";
        if (sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null) return "step_counter";
        if (sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) != null) return "step_detector";
        return "none";
    }

    public static boolean isEnabledInPrefs(Context context) {
        return getPrefs(context).getBoolean(KEY_ENABLED, true);
    }

    public static void saveConfig(Context context, int dailyGoal, float heightCm, float weightKg, float strideM) {
        SharedPreferences.Editor ed = getPrefs(context).edit();
        if (dailyGoal >= 500) {
            ed.putInt(KEY_DAILY_GOAL, dailyGoal);
        }
        if (heightCm > 50f && heightCm < 260f) {
            ed.putFloat(KEY_HEIGHT_CM, heightCm);
        }
        if (weightKg > 20f && weightKg < 400f) {
            ed.putFloat(KEY_WEIGHT_KG, weightKg);
        }
        if (strideM >= 0.40f && strideM <= 1.40f) {
            ed.putFloat(KEY_STRIDE_M, strideM);
        } else if (strideM < 0f) {
            ed.remove(KEY_STRIDE_M);
        }
        ed.apply();
    }

    private static boolean clearTransitIfStale(Context context, SharedPreferences p) {
        boolean inTransit = p.getBoolean(KEY_IN_TRANSIT, false);
        long nowMs = System.currentTimeMillis();
        long nowElapsedNs = SystemClock.elapsedRealtimeNanos();
        long lastEventNs = p.getLong(KEY_TRANSIT_LAST_EVENT_NS, 0L);

        // Phone rebooted since the last transition event -> reset monotonic marker and stale lock
        if (lastEventNs > 0L && nowElapsedNs < lastEventNs) {
            transitCancelGen += 1;
            p.edit()
                    .putLong(KEY_TRANSIT_LAST_EVENT_NS, 0L)
                    .putBoolean(KEY_IN_TRANSIT, false)
                    .putString(KEY_TRANSIT_TYPE, "none")
                    .putLong(KEY_TRANSIT_SINCE_MS, 0L)
                    .putLong(KEY_TRANSIT_LAST_EVENT_MS, 0L)
                    .apply();
            return inTransit;
        }

        if (!inTransit) return false;

        long sinceMs = p.getLong(KEY_TRANSIT_SINCE_MS, 0L);
        long lastEventMs = p.getLong(KEY_TRANSIT_LAST_EVENT_MS, sinceMs);
        boolean noTimestamp = sinceMs <= 0L;
        boolean clockBackwards = lastEventMs > nowMs + 60_000L;
        boolean expired = !noTimestamp && (nowMs - lastEventMs) > TRANSIT_MAX_AGE_MS;
        if (noTimestamp || clockBackwards || expired) {
            transitCancelGen += 1;
            p.edit()
                    .putBoolean(KEY_IN_TRANSIT, false)
                    .putString(KEY_TRANSIT_TYPE, "none")
                    .putLong(KEY_TRANSIT_SINCE_MS, 0L)
                    .putLong(KEY_TRANSIT_LAST_EVENT_MS, 0L)
                    .apply();
            return true;
        }
        return false;
    }

    public static void handleTransitEnter(Context context, String transitType, long eventElapsedNs) {
        SharedPreferences p = getPrefs(context);
        long nowMs = System.currentTimeMillis();
        long nowElapsedNs = SystemClock.elapsedRealtimeNanos();
        clearTransitIfStale(context, p);

        // Respect manual dismissal cooldown so a false positive doesn't immediately re-lock
        long dismissedUntil = p.getLong(KEY_TRANSIT_DISMISSED_UNTIL_MS, 0L);
        if (dismissedUntil > nowMs) {
            return;
        }

        // Ignore stale delayed ENTER transitions (e.g. flushed hours later after Doze)
        if (eventElapsedNs > 0L && nowElapsedNs >= eventElapsedNs) {
            long ageMs = (nowElapsedNs - eventElapsedNs) / 1_000_000L;
            if (ageMs > TRANSIT_MAX_EVENT_DELAY_MS) {
                return;
            }
        }

        // Ignore out-of-order transitions older than the last processed event
        long lastEventNs = p.getLong(KEY_TRANSIT_LAST_EVENT_NS, 0L);
        if (eventElapsedNs > 0L && lastEventNs > 0L && eventElapsedNs <= lastEventNs) {
            return;
        }

        String nextType = "bicycle".equals(transitType) ? "bicycle" : "vehicle";
        long markerNs = eventElapsedNs > 0L ? eventElapsedNs : nowElapsedNs;

        if (p.getBoolean(KEY_IN_TRANSIT, false)) {
            p.edit()
                    .putString(KEY_TRANSIT_TYPE, nextType)
                    .putLong(KEY_TRANSIT_LAST_EVENT_MS, nowMs)
                    .putLong(KEY_TRANSIT_LAST_EVENT_NS, markerNs)
                    .apply();
            return;
        }

        p.edit().putLong(KEY_TRANSIT_LAST_EVENT_NS, markerNs).apply();

        // Ask the foreground service to verify real vehicle motion before blocking the counter
        try {
            Intent verifyIntent = new Intent(context, PedometerForegroundService.class);
            verifyIntent.setAction(ACTION_VERIFY_TRANSIT);
            verifyIntent.putExtra(EXTRA_TRANSIT_TYPE, nextType);
            verifyIntent.putExtra(EXTRA_EVENT_ELAPSED_NS, markerNs);
            verifyIntent.putExtra(EXTRA_EVENT_WALL_MS, nowMs);
            ContextCompat.startForegroundService(context, verifyIntent);
        } catch (Exception ignored) {
            // Fail safe: do not lock the user into a false vehicle alert when background start is blocked
        }
    }

    public static void clearTransitState(Context context, long eventElapsedNs, boolean manualDismiss) {
        SharedPreferences p = getPrefs(context);
        long nowMs = System.currentTimeMillis();
        long nowElapsedNs = SystemClock.elapsedRealtimeNanos();
        clearTransitIfStale(context, p);

        if (!manualDismiss && eventElapsedNs > 0L) {
            long lastEventNs = p.getLong(KEY_TRANSIT_LAST_EVENT_NS, 0L);
            if (lastEventNs > 0L && eventElapsedNs < lastEventNs) {
                return;
            }
        }

        transitCancelGen += 1;
        boolean prev = p.getBoolean(KEY_IN_TRANSIT, false);
        SharedPreferences.Editor ed = p.edit()
                .putBoolean(KEY_IN_TRANSIT, false)
                .putString(KEY_TRANSIT_TYPE, "none")
                .putLong(KEY_TRANSIT_SINCE_MS, 0L)
                .putLong(KEY_TRANSIT_LAST_EVENT_MS, 0L);
        if (eventElapsedNs > 0L) {
            ed.putLong(KEY_TRANSIT_LAST_EVENT_NS, eventElapsedNs);
        } else if (manualDismiss) {
            ed.putLong(KEY_TRANSIT_LAST_EVENT_NS, nowElapsedNs);
        }
        if (manualDismiss) {
            ed.putLong(KEY_TRANSIT_DISMISSED_UNTIL_MS, nowMs + TRANSIT_DISMISS_COOLDOWN_MS);
        }
        ed.apply();

        if (prev || manualDismiss) {
            try {
                Intent refreshIntent = new Intent(context, PedometerForegroundService.class);
                refreshIntent.setAction(ACTION_REFRESH);
                ContextCompat.startForegroundService(context, refreshIntent);
            } catch (Exception ignored) {
            }
            notifyListener();
        }
    }

    public static void setTransitState(Context context, boolean inTransit, String transitType) {
        if (!inTransit) {
            clearTransitState(context, 0L, false);
            return;
        }
        SharedPreferences p = getPrefs(context);
        boolean prev = p.getBoolean(KEY_IN_TRANSIT, false);
        long nowMs = System.currentTimeMillis();
        long nowElapsedNs = SystemClock.elapsedRealtimeNanos();
        String nextType = (transitType != null && !transitType.isEmpty()) ? transitType : "none";
        SharedPreferences.Editor ed = p.edit()
                .putBoolean(KEY_IN_TRANSIT, true)
                .putString(KEY_TRANSIT_TYPE, nextType)
                .putLong(KEY_TRANSIT_LAST_EVENT_MS, nowMs)
                .putLong(KEY_TRANSIT_LAST_EVENT_NS, nowElapsedNs);
        if (!prev || p.getLong(KEY_TRANSIT_SINCE_MS, 0L) <= 0L) {
            ed.putLong(KEY_TRANSIT_SINCE_MS, nowMs);
        }
        ed.apply();
        pendingStepsBuffer = 0;
        walkingBoutConfirmed = false;
        if (!prev) {
            try {
                Intent refreshIntent = new Intent(context, PedometerForegroundService.class);
                refreshIntent.setAction(ACTION_REFRESH);
                ContextCompat.startForegroundService(context, refreshIntent);
            } catch (Exception ignored) {
            }
            notifyListener();
        }
    }

    public static boolean isIgnoringBatteryOptimizations(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm == null) return true;
            return pm.isIgnoringBatteryOptimizations(context.getPackageName());
        } catch (Exception ignored) {
            return true;
        }
    }

    public static void resetTodayInPrefs(Context context) {
        SharedPreferences p = getPrefs(context);
        long lastRaw = p.getLong(KEY_LAST_RAW, -1L);
        SharedPreferences.Editor ed = p.edit()
                .putString(KEY_DATE_YMD, getTodayYmd())
                .putInt(KEY_DAILY_STEPS, 0)
                .putInt(KEY_ACTIVE_SEC, 0)
                .putInt(KEY_REJECTED_COUNT, 0)
                .putLong(KEY_LAST_STEP_TS, 0L)
                .putBoolean(KEY_IN_TRANSIT, false)
                .putString(KEY_TRANSIT_TYPE, "none")
                .putLong(KEY_TRANSIT_SINCE_MS, 0L)
                .putLong(KEY_TRANSIT_LAST_EVENT_MS, 0L);
        if (lastRaw >= 0L) {
            ed.putLong(KEY_BASELINE_RAW, lastRaw).putBoolean(KEY_HAS_BASELINE, true);
        } else {
            ed.putBoolean(KEY_HAS_BASELINE, false);
        }
        ed.apply();
        transitCancelGen += 1;
        pendingStepsBuffer = 0;
        walkingBoutConfirmed = false;
    }

    public static boolean restoreTodaySteps(
            Context context,
            String dateYmd,
            int restoredSteps,
            int restoredElapsedSec,
            int dailyGoal,
            float strideM
    ) {
        String today = getTodayYmd();
        if (dateYmd == null || !dateYmd.equals(today)) {
            return false;
        }
        SharedPreferences p = getPrefs(context);
        performStaticRolloverCheck(context, p);

        int currentSteps = p.getInt(KEY_DAILY_STEPS, 0);
        int currentElapsed = p.getInt(KEY_ACTIVE_SEC, 0);
        int targetSteps = Math.max(currentSteps, Math.max(0, restoredSteps));
        int targetElapsed = Math.max(currentElapsed, Math.max(0, restoredElapsedSec));

        boolean stepsChanged = targetSteps > currentSteps;
        boolean elapsedChanged = targetElapsed > currentElapsed;
        boolean goalChanged = dailyGoal >= 500 && dailyGoal != p.getInt(KEY_DAILY_GOAL, 10000);
        float currentStride = p.getFloat(KEY_STRIDE_M, -1f);
        boolean strideChanged = strideM >= 0.40f && strideM <= 1.40f && Math.abs(strideM - currentStride) > 0.001f;

        if (!stepsChanged && !elapsedChanged && !goalChanged && !strideChanged) {
            return false;
        }

        SharedPreferences.Editor ed = p.edit().putString(KEY_DATE_YMD, today);
        if (stepsChanged) {
            ed.putInt(KEY_DAILY_STEPS, targetSteps);
            // Keep KEY_LAST_RAW untouched and realign baseline so future hardware readings
            // only add new steps taken after the restore.
            if (p.getBoolean(KEY_HAS_BASELINE, false)) {
                long lastRaw = p.getLong(KEY_LAST_RAW, -1L);
                if (lastRaw >= 0L) {
                    ed.putLong(KEY_BASELINE_RAW, lastRaw - targetSteps);
                }
            }
        }
        if (elapsedChanged) {
            ed.putInt(KEY_ACTIVE_SEC, targetElapsed);
        }
        if (goalChanged) {
            ed.putInt(KEY_DAILY_GOAL, dailyGoal);
        }
        if (strideChanged) {
            ed.putFloat(KEY_STRIDE_M, strideM);
        }
        ed.apply();
        notifyListener();
        return true;
    }

    public static void acknowledgeRollovers(Context context, JSONArray datesToRemove) {
        if (datesToRemove == null || datesToRemove.length() == 0) return;
        SharedPreferences p = getPrefs(context);
        try {
            JSONArray existing = new JSONArray(p.getString(KEY_PENDING_ROLLOVERS, "[]"));
            JSONArray kept = new JSONArray();
            for (int i = 0; i < existing.length(); i++) {
                JSONObject item = existing.optJSONObject(i);
                if (item == null) continue;
                String d = item.optString("dateYmd", "");
                boolean remove = false;
                for (int j = 0; j < datesToRemove.length(); j++) {
                    if (d.equals(datesToRemove.optString(j, ""))) {
                        remove = true;
                        break;
                    }
                }
                if (!remove) kept.put(item);
            }
            p.edit().putString(KEY_PENDING_ROLLOVERS, kept.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    public static JSONObject buildStateSnapshot(Context context) {
        SharedPreferences p = getPrefs(context);
        performStaticRolloverCheck(context, p);
        clearTransitIfStale(context, p);

        JSONObject obj = new JSONObject();
        try {
            String sensorType = detectSensorType(context);
            boolean available = !"none".equals(sensorType);
            int steps = p.getInt(KEY_DAILY_STEPS, 0);
            int activeSec = p.getInt(KEY_ACTIVE_SEC, 0);
            int goal = p.getInt(KEY_DAILY_GOAL, 10000);
            int rejected = p.getInt(KEY_REJECTED_COUNT, 0);
            float customStride = p.getFloat(KEY_STRIDE_M, 0f);
            boolean inTransit = p.getBoolean(KEY_IN_TRANSIT, false);
            String transitType = p.getString(KEY_TRANSIT_TYPE, "none");
            String dateYmd = p.getString(KEY_DATE_YMD, getTodayYmd());
            JSONArray pending = new JSONArray(p.getString(KEY_PENDING_ROLLOVERS, "[]"));

            obj.put("available", available);
            obj.put("sensorType", sensorType);
            obj.put("enabled", true);
            obj.put("running", isRunning);
            obj.put("serviceAlive", isRunning);
            obj.put("steps", steps);
            obj.put("elapsedSec", activeSec);
            obj.put("dailyGoal", goal);
            obj.put("dateYmd", dateYmd);
            obj.put("gaitConfirmed", walkingBoutConfirmed);
            obj.put("pendingSteps", pendingStepsBuffer);
            obj.put("rejectedCount", rejected);
            obj.put("inTransit", inTransit);
            obj.put("transitType", transitType);
            obj.put("batteryOptimizationIgnored", isIgnoringBatteryOptimizations(context));
            if (customStride >= 0.40f && customStride <= 1.40f) {
                obj.put("customStrideM", customStride);
            }
            obj.put("pendingRollovers", pending);
        } catch (Exception ignored) {
        }
        return obj;
    }

    private static void performStaticRolloverCheck(Context context, SharedPreferences p) {
        String today = getTodayYmd();
        String savedDate = p.getString(KEY_DATE_YMD, null);
        if (savedDate == null) {
            p.edit().putString(KEY_DATE_YMD, today).apply();
            return;
        }
        if (savedDate.equals(today)) return;

        int prevSteps = p.getInt(KEY_DAILY_STEPS, 0);
        int prevActiveSec = p.getInt(KEY_ACTIVE_SEC, 0);
        String lastRolled = p.getString(KEY_LAST_ROLLED_DATE, "");
        long lastRaw = p.getLong(KEY_LAST_RAW, -1L);

        SharedPreferences.Editor ed = p.edit()
                .putString(KEY_DATE_YMD, today)
                .putInt(KEY_DAILY_STEPS, 0)
                .putInt(KEY_ACTIVE_SEC, 0)
                .putInt(KEY_REJECTED_COUNT, 0)
                .putLong(KEY_LAST_STEP_TS, 0L)
                .putBoolean(KEY_IN_TRANSIT, false)
                .putString(KEY_TRANSIT_TYPE, "none")
                .putLong(KEY_TRANSIT_SINCE_MS, 0L)
                .putLong(KEY_TRANSIT_LAST_EVENT_MS, 0L);

        if (lastRaw >= 0L) {
            ed.putLong(KEY_BASELINE_RAW, lastRaw).putBoolean(KEY_HAS_BASELINE, true);
        } else {
            ed.putBoolean(KEY_HAS_BASELINE, false);
        }

        transitCancelGen += 1;
        pendingStepsBuffer = 0;
        walkingBoutConfirmed = false;

        if (prevSteps > 0 && !savedDate.equals(lastRolled)) {
            int durationSec = prevActiveSec >= 60 ? prevActiveSec : Math.max(60, Math.round(prevSteps / 1.67f));
            try {
                JSONArray queue = new JSONArray(p.getString(KEY_PENDING_ROLLOVERS, "[]"));
                boolean exists = false;
                for (int i = 0; i < queue.length(); i++) {
                    JSONObject existing = queue.optJSONObject(i);
                    if (existing != null && savedDate.equals(existing.optString("dateYmd", ""))) {
                        exists = true;
                        break;
                    }
                }
                if (!exists) {
                    JSONObject rec = new JSONObject();
                    rec.put("dateYmd", savedDate);
                    rec.put("steps", prevSteps);
                    rec.put("elapsedSec", durationSec);
                    queue.put(rec);
                }
                ed.putString(KEY_PENDING_ROLLOVERS, queue.toString());
                ed.putString(KEY_LAST_ROLLED_DATE, savedDate);
            } catch (Exception ignored) {
            }
            ed.apply();
            showRolloverNotificationStatic(context, prevSteps);
        } else {
            ed.apply();
        }
    }

    private static void showRolloverNotificationStatic(Context context, int prevSteps) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                return;
            }
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            ensureChannels(context, nm);

            Intent openIntent = new Intent(context, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent contentPi = PendingIntent.getActivity(
                    context,
                    102,
                    openIntent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            );

            String formattedSteps = String.format(Locale.FRANCE, "%,d", prevSteps);
            Notification n = new NotificationCompat.Builder(context, ROLLOVER_CHANNEL_ID)
                    .setSmallIcon(resolveSmallIcon(context))
                    .setContentTitle("Kinetik · Journée enregistrée")
                    .setContentText(formattedSteps + " pas prêts pour Cardio et Podomètre. Compteur remis à zéro.")
                    .setContentIntent(contentPi)
                    .setAutoCancel(true)
                    .setSilent(true)
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .build();
            nm.notify(ROLLOVER_NOTIFICATION_ID, n);
        } catch (Exception ignored) {
        }
    }

    private static void ensureChannels(Context context, NotificationManager nm) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel liveChannel = new NotificationChannel(
                    CHANNEL_ID,
                    "Podomètre actif 24/7",
                    NotificationManager.IMPORTANCE_LOW
            );
            liveChannel.setDescription("Affiche les pas quotidiens en continu sans son ni vibration.");
            liveChannel.setShowBadge(false);
            liveChannel.enableLights(false);
            liveChannel.enableVibration(false);
            liveChannel.setSound(null, null);
            nm.createNotificationChannel(liveChannel);

            NotificationChannel rollChannel = new NotificationChannel(
                    ROLLOVER_CHANNEL_ID,
                    "Résumé quotidien du podomètre",
                    NotificationManager.IMPORTANCE_LOW
            );
            rollChannel.setDescription("Notification discrète lors de la remise à zéro automatique à minuit.");
            rollChannel.setShowBadge(false);
            rollChannel.enableVibration(false);
            rollChannel.setSound(null, null);
            nm.createNotificationChannel(rollChannel);
        }
    }

    private static int resolveSmallIcon(Context context) {
        int resId = context.getResources().getIdentifier("ic_launcher", "mipmap", context.getPackageName());
        if (resId != 0) return resId;
        int appIcon = context.getApplicationInfo().icon;
        if (appIcon != 0) return appIcon;
        return android.R.drawable.ic_menu_directions;
    }

    private static void notifyListener() {
        StepListener l = listenerRef.get();
        if (l != null) {
            l.onStateChanged();
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = getPrefs(this);
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager != null) {
            accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
            stepSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
            if (stepSensor != null) {
                usingCounterSensor = true;
                activeSensorType = "step_counter";
            } else {
                stepSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
                usingCounterSensor = false;
                activeSensorType = stepSensor != null ? "step_detector" : "none";
            }
        }
        registerDateReceiver();
        registerPowerReceiver();
        registerMidnightReceiver();
        scheduleMidnightRolloverAlarm();
    }

    private void registerDateReceiver() {
        if (dateReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_DATE_CHANGED);
            filter.addAction(Intent.ACTION_TIME_CHANGED);
            filter.addAction(Intent.ACTION_TIMEZONE_CHANGED);
            ContextCompat.registerReceiver(this, dateReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
            dateReceiverRegistered = true;
        } catch (Exception ignored) {
        }
    }

    private void registerPowerReceiver() {
        if (powerReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_POWER_CONNECTED);
            filter.addAction(Intent.ACTION_POWER_DISCONNECTED);
            ContextCompat.registerReceiver(this, powerReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
            powerReceiverRegistered = true;
        } catch (Exception ignored) {
        }
    }

    private void registerMidnightReceiver() {
        if (midnightReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(ACTION_MIDNIGHT_ROLLOVER);
            ContextCompat.registerReceiver(this, midnightReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
            midnightReceiverRegistered = true;
        } catch (Exception ignored) {
        }
    }

    private PendingIntent getMidnightPendingIntent() {
        if (midnightPendingIntent != null) return midnightPendingIntent;
        Intent intent = new Intent(ACTION_MIDNIGHT_ROLLOVER);
        intent.setPackage(getPackageName());
        midnightPendingIntent = PendingIntent.getBroadcast(
                this,
                MIDNIGHT_ALARM_CODE,
                intent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
        return midnightPendingIntent;
    }

    private void scheduleMidnightRolloverAlarm() {
        try {
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            Calendar cal = Calendar.getInstance();
            cal.add(Calendar.DAY_OF_YEAR, 1);
            cal.set(Calendar.HOUR_OF_DAY, 0);
            cal.set(Calendar.MINUTE, 0);
            cal.set(Calendar.SECOND, 5);
            cal.set(Calendar.MILLISECOND, 0);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), getMidnightPendingIntent());
        } catch (Exception ignored) {
        }
    }

    private void cancelMidnightRolloverAlarm() {
        try {
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            if (am != null && midnightPendingIntent != null) {
                am.cancel(midnightPendingIntent);
            }
        } catch (Exception ignored) {
        }
    }

    private void resetGaitRuntime() {
        pendingStepsBuffer = 0;
        walkingBoutConfirmed = false;
        pendingStartMs = 0L;
        pendingStartNs = 0L;
        pendingLastMs = 0L;
        detectorLastCandidateMs = 0L;
        detectorIntervalCount = 0;
        detectorShakeStrikes = 0;
        recentBurstHead = 0;
        recentBurstCount = 0;
        handler.removeCallbacks(expiryRunnable);
    }

    private void scheduleBufferExpiryIfNeeded() {
        handler.removeCallbacks(expiryRunnable);
        if (!isRunning) return;
        if (pendingStepsBuffer > 0) {
            handler.postDelayed(expiryRunnable, PENDING_IDLE_TIMEOUT_MS + 200L);
        } else if (walkingBoutConfirmed) {
            handler.postDelayed(expiryRunnable, BOUT_TIMEOUT_MS + 200L);
        }
    }

    private void recordRecentBurst(long nowMs, int delta) {
        recentBurstMs[recentBurstHead] = nowMs;
        recentBurstDelta[recentBurstHead] = delta;
        recentBurstHead = (recentBurstHead + 1) % RECENT_BURST_CAP;
        if (recentBurstCount < RECENT_BURST_CAP) recentBurstCount += 1;
    }

    private int sumStepsInShakeWindow(long nowMs) {
        int sum = 0;
        for (int i = 0; i < recentBurstCount; i++) {
            int idx = (recentBurstHead - 1 - i + RECENT_BURST_CAP) % RECENT_BURST_CAP;
            if ((nowMs - recentBurstMs[idx]) <= SHAKE_WINDOW_MS) {
                sum += recentBurstDelta[idx];
            } else {
                break;
            }
        }
        return sum;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_CLEAR_TRANSIT.equals(action)) {
            cancelTransitVerification();
            clearTransitState(this, 0L, true);
            checkAndRolloverIfNeeded(true);
            if (!isRunning) {
                boolean startedFg = startForegroundSafe(buildLiveNotification(null));
                if (startedFg) {
                    isRunning = true;
                    registerSensor();
                    registerActivityTransitions();
                    scheduleMidnightRolloverAlarm();
                }
            } else {
                updateNotificationIfNeeded(true, null);
            }
            notifyListener();
            return START_STICKY;
        }

        if (ACTION_VERIFY_TRANSIT.equals(action)) {
            if (!isRunning) {
                boolean startedFg = startForegroundSafe(buildLiveNotification(null));
                if (startedFg) {
                    isRunning = true;
                    registerSensor();
                    registerActivityTransitions();
                    scheduleMidnightRolloverAlarm();
                }
            }
            String transitType = intent != null ? intent.getStringExtra(EXTRA_TRANSIT_TYPE) : "vehicle";
            long eventElapsedNs = intent != null ? intent.getLongExtra(EXTRA_EVENT_ELAPSED_NS, 0L) : 0L;
            long eventWallMs = intent != null ? intent.getLongExtra(EXTRA_EVENT_WALL_MS, System.currentTimeMillis()) : System.currentTimeMillis();
            startTransitVerification(transitType, eventElapsedNs, eventWallMs);
            return START_STICKY;
        }

        if (ACTION_RESET_TODAY.equals(action)) {
            cancelTransitVerification();
            resetTodayInPrefs(this);
            lastSensorEventMs = 0L;
            lastSensorEventNs = 0L;
            lastConfirmedStepMs = 0L;
            resetGaitRuntime();
            updateNotificationIfNeeded(true, null);
            notifyListener();
            return START_STICKY;
        }

        if (ACTION_REFRESH.equals(action)) {
            checkAndRolloverIfNeeded(true);
            clearTransitIfStale(this, prefs);
            if (!isRunning) {
                boolean startedFg = startForegroundSafe(buildLiveNotification(null));
                if (startedFg) {
                    isRunning = true;
                    registerSensor();
                    registerActivityTransitions();
                    scheduleMidnightRolloverAlarm();
                }
            } else {
                registerActivityTransitions();
                updateNotificationIfNeeded(true, null);
            }
            notifyListener();
            return START_STICKY;
        }

        // Always-on START (or system restart via START_STICKY with null intent)
        prefs.edit().putBoolean(KEY_ENABLED, true).apply();
        checkAndRolloverIfNeeded(true);
        clearTransitIfStale(this, prefs);
        boolean startedFg = startForegroundSafe(buildLiveNotification(null));
        if (!startedFg) {
            isRunning = false;
            stopSelf();
            notifyListener();
            return START_NOT_STICKY;
        }

        isRunning = true;
        registerSensor();
        registerActivityTransitions();
        scheduleMidnightRolloverAlarm();
        updateNotificationIfNeeded(true, null);
        notifyListener();
        return START_STICKY;
    }

    private void startTransitVerification(String transitType, long eventElapsedNs, long eventWallMs) {
        if (prefs.getLong(KEY_TRANSIT_DISMISSED_UNTIL_MS, 0L) > System.currentTimeMillis()) {
            return;
        }
        if (prefs.getBoolean(KEY_IN_TRANSIT, false)) {
            return;
        }
        if (eventElapsedNs > 0L && prefs.getLong(KEY_TRANSIT_LAST_EVENT_NS, 0L) > eventElapsedNs) {
            return;
        }
        cancelTransitVerification();
        if (sensorManager == null || accelSensor == null) {
            // Cannot verify motion without accelerometer -> fail safe instead of locking user out
            return;
        }
        transitVerifyActive = true;
        pendingTransitType = "bicycle".equals(transitType) ? "bicycle" : "vehicle";
        pendingTransitEventNs = eventElapsedNs;
        pendingTransitWallMs = eventWallMs;
        pendingTransitGen = transitCancelGen;
        transitSampleCount = 0;
        transitMagSum = 0.0;
        transitMagSqSum = 0.0;
        transitMagMin = Double.MAX_VALUE;
        transitMagMax = Double.MIN_VALUE;

        try {
            sensorManager.registerListener(transitAccelListener, accelSensor, SensorManager.SENSOR_DELAY_NORMAL);
            handler.postDelayed(transitVerifyTimeoutRunnable, TRANSIT_VERIFY_DURATION_MS);
        } catch (Exception ignored) {
            cancelTransitVerification();
        }
    }

    private void cancelTransitVerification() {
        handler.removeCallbacks(transitVerifyTimeoutRunnable);
        if (transitVerifyActive && sensorManager != null) {
            try {
                sensorManager.unregisterListener(transitAccelListener);
            } catch (Exception ignored) {
            }
        }
        transitVerifyActive = false;
        transitSampleCount = 0;
    }

    private void finishTransitVerification() {
        if (!transitVerifyActive) return;
        int gen = pendingTransitGen;
        String nextType = pendingTransitType;
        long eventNs = pendingTransitEventNs;
        long wallMs = pendingTransitWallMs;
        int n = transitSampleCount;
        double sum = transitMagSum;
        double sqSum = transitMagSqSum;
        double minMag = transitMagMin;
        double maxMag = transitMagMax;

        cancelTransitVerification();

        // Cancelled by STILL / WALKING / RUNNING / EXIT / manual dismiss during the 3.2s check
        if (gen != transitCancelGen) return;
        if (eventNs > 0L && prefs.getLong(KEY_TRANSIT_LAST_EVENT_NS, 0L) > eventNs) return;
        if (prefs.getLong(KEY_TRANSIT_DISMISSED_UNTIL_MS, 0L) > System.currentTimeMillis()) return;
        if (n < TRANSIT_VERIFY_MIN_SAMPLES) {
            // Not enough samples delivered in 3.2s (deep stillness / Doze) -> treat as stationary false positive
            return;
        }

        double mean = sum / n;
        double variance = Math.max(0.0, (sqSum / n) - (mean * mean));
        double stdDev = Math.sqrt(variance);
        double range = maxMag - minMag;

        // Resting phone on a bed, mattress, or nightstand shows flat gravity magnitude with minimal jitter
        if (stdDev < TRANSIT_VERIFY_STILL_STDDEV && range < TRANSIT_VERIFY_STILL_RANGE) {
            return;
        }

        // Motion confirmed -> enable transit lock with timestamp so it can auto-expire & be dismissed
        long nowMs = System.currentTimeMillis();
        long nowElapsedNs = SystemClock.elapsedRealtimeNanos();
        prefs.edit()
                .putBoolean(KEY_IN_TRANSIT, true)
                .putString(KEY_TRANSIT_TYPE, nextType)
                .putLong(KEY_TRANSIT_SINCE_MS, wallMs > 0L ? wallMs : nowMs)
                .putLong(KEY_TRANSIT_LAST_EVENT_MS, nowMs)
                .putLong(KEY_TRANSIT_LAST_EVENT_NS, eventNs > 0L ? eventNs : nowElapsedNs)
                .apply();
        pendingStepsBuffer = 0;
        walkingBoutConfirmed = false;
        updateNotificationIfNeeded(true, null);
        notifyListener();
    }

    private PendingIntent getTransitionPendingIntent() {
        if (transitionPendingIntent != null) return transitionPendingIntent;
        Intent intent = new Intent(this, ActivityTransitionReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        transitionPendingIntent = PendingIntent.getBroadcast(
                this,
                TRANSITION_PENDING_INTENT_CODE,
                intent,
                flags
        );
        return transitionPendingIntent;
    }

    private void registerActivityTransitions() {
        if (activityTransitionsRegistered) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                && ContextCompat.checkSelfPermission(this, android.Manifest.permission.ACTIVITY_RECOGNITION)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        try {
            List<ActivityTransition> transitions = new ArrayList<>();
            int[] activities = new int[]{
                    DetectedActivity.IN_VEHICLE,
                    DetectedActivity.ON_BICYCLE,
                    DetectedActivity.WALKING,
                    DetectedActivity.RUNNING,
                    DetectedActivity.STILL
            };
            for (int act : activities) {
                transitions.add(new ActivityTransition.Builder()
                        .setActivityType(act)
                        .setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_ENTER)
                        .build());
                if (act == DetectedActivity.IN_VEHICLE || act == DetectedActivity.ON_BICYCLE) {
                    transitions.add(new ActivityTransition.Builder()
                            .setActivityType(act)
                            .setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_EXIT)
                            .build());
                }
            }
            ActivityTransitionRequest request = new ActivityTransitionRequest(transitions);
            ActivityRecognition.getClient(this)
                    .requestActivityTransitionUpdates(request, getTransitionPendingIntent())
                    .addOnSuccessListener(unused -> activityTransitionsRegistered = true)
                    .addOnFailureListener(e -> activityTransitionsRegistered = false);
        } catch (Exception ignored) {
            activityTransitionsRegistered = false;
        }
    }

    private void unregisterActivityTransitions() {
        if (!activityTransitionsRegistered) return;
        try {
            ActivityRecognition.getClient(this)
                    .removeActivityTransitionUpdates(getTransitionPendingIntent());
        } catch (Exception ignored) {
        }
        activityTransitionsRegistered = false;
    }

    private boolean startForegroundSafe(Notification notification) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) ensureChannels(this, nm);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            lastNotificationUpdateMs = System.currentTimeMillis();
            lastNotificationSteps = prefs.getInt(KEY_DAILY_STEPS, 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void registerSensor() {
        if (sensorManager == null || stepSensor == null) return;
        sensorManager.unregisterListener(this);
        sensorManager.registerListener(this, stepSensor, SensorManager.SENSOR_DELAY_NORMAL, 1_000_000);
    }

    private void unregisterSensor() {
        if (sensorManager != null) {
            sensorManager.unregisterListener(this);
        }
    }

    private void checkAndRolloverIfNeeded(boolean refreshDate) {
        if (!refreshDate) return;
        int prevDaily = prefs.getInt(KEY_DAILY_STEPS, 0);
        performStaticRolloverCheck(this, prefs);
        if (prevDaily > 0 && prefs.getInt(KEY_DAILY_STEPS, 0) == 0) {
            lastConfirmedStepMs = 0L;
            resetGaitRuntime();
        }
    }

    private void recordRejected(int count) {
        if (count <= 0) return;
        int next = prefs.getInt(KEY_REJECTED_COUNT, 0) + count;
        prefs.edit().putInt(KEY_REJECTED_COUNT, next).apply();
    }

    private boolean isDevicePluggedIn() {
        try {
            Intent statusIntent = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (statusIntent == null) return false;
            int plugged = statusIntent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
            return plugged != 0;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void expireStaleGaitBuffers(long nowMs) {
        boolean changed = false;
        long lastPendingRef = pendingLastMs > 0L ? pendingLastMs : pendingStartMs;
        if (pendingStepsBuffer > 0 && lastPendingRef > 0L && (nowMs - lastPendingRef) > PENDING_IDLE_TIMEOUT_MS) {
            recordRejected(pendingStepsBuffer);
            pendingStepsBuffer = 0;
            pendingStartMs = 0L;
            pendingStartNs = 0L;
            pendingLastMs = 0L;
            detectorIntervalCount = 0;
            detectorShakeStrikes = 0;
            changed = true;
        }
        if (walkingBoutConfirmed && lastConfirmedStepMs > 0L && (nowMs - lastConfirmedStepMs) > BOUT_TIMEOUT_MS) {
            walkingBoutConfirmed = false;
            recentBurstHead = 0;
            recentBurstCount = 0;
            detectorShakeStrikes = 0;
            changed = true;
        }
        if (changed) notifyListener();
    }

    private void commitValidatedSteps(int count, long nowMs) {
        if (count <= 0) return;
        int currentDaily = prefs.getInt(KEY_DAILY_STEPS, 0) + count;
        int activeSec = prefs.getInt(KEY_ACTIVE_SEC, 0);
        long lastStepTs = prefs.getLong(KEY_LAST_STEP_TS, 0L);

        if (lastStepTs > 0L) {
            long gapSec = (nowMs - lastStepTs) / 1000L;
            if (gapSec >= 1L && gapSec <= 14L) {
                activeSec += (int) gapSec;
            } else {
                activeSec += Math.max(1, Math.round(count / 1.67f));
            }
        } else {
            activeSec += Math.max(1, Math.round(count / 1.67f));
        }

        prefs.edit()
                .putInt(KEY_DAILY_STEPS, currentDaily)
                .putInt(KEY_ACTIVE_SEC, activeSec)
                .putLong(KEY_LAST_STEP_TS, nowMs)
                .apply();
        lastConfirmedStepMs = nowMs;
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.values == null || event.values.length == 0) return;

        checkAndRolloverIfNeeded(true);
        long nowMs = System.currentTimeMillis();
        long eventTsNs = event.timestamp;
        expireStaleGaitBuffers(nowMs);

        if (usingCounterSensor) {
            handleStepCounterEvent(Math.round(event.values[0]), nowMs, eventTsNs);
        } else {
            handleStepDetectorEvent(event.values[0], nowMs, eventTsNs);
        }
        scheduleBufferExpiryIfNeeded();
    }

    private void handleStepCounterEvent(long raw, long nowMs, long eventTsNs) {
        if (raw < 0L) return;

        boolean hasBaseline = prefs.getBoolean(KEY_HAS_BASELINE, false);
        long lastRaw = prefs.getLong(KEY_LAST_RAW, raw);

        if (!hasBaseline) {
            // Anchor baseline on first reading so prior steps since boot are never counted
            prefs.edit()
                    .putLong(KEY_BASELINE_RAW, raw)
                    .putLong(KEY_LAST_RAW, raw)
                    .putLong(KEY_LAST_RAW_TS, nowMs)
                    .putLong(KEY_LAST_RAW_EVENT_NS, eventTsNs)
                    .putBoolean(KEY_HAS_BASELINE, true)
                    .apply();
            lastSensorEventMs = nowMs;
            lastSensorEventNs = eventTsNs;
            return;
        }

        if (raw < lastRaw) {
            // Phone rebooted: hardware counter reset to 0 — preserve today's validated steps and re-anchor
            int currentDaily = prefs.getInt(KEY_DAILY_STEPS, 0);
            prefs.edit()
                    .putLong(KEY_BASELINE_RAW, raw - currentDaily)
                    .putLong(KEY_LAST_RAW, raw)
                    .putLong(KEY_LAST_RAW_TS, nowMs)
                    .putLong(KEY_LAST_RAW_EVENT_NS, eventTsNs)
                    .apply();
            resetGaitRuntime();
            lastSensorEventMs = nowMs;
            lastSensorEventNs = eventTsNs;
            return;
        }

        long deltaLong = raw - lastRaw;
        if (deltaLong <= 0L) {
            lastSensorEventMs = nowMs;
            if (eventTsNs > 0L) lastSensorEventNs = eventTsNs;
            prefs.edit()
                    .putLong(KEY_LAST_RAW_TS, nowMs)
                    .putLong(KEY_LAST_RAW_EVENT_NS, eventTsNs)
                    .apply();
            return;
        }

        // Compute gap using monotonic hardware sensor nanoseconds (accurate across Doze & clock changes)
        long persistedEventNs = prefs.getLong(KEY_LAST_RAW_EVENT_NS, 0L);
        long prevEventNs = lastSensorEventNs > 0L ? lastSensorEventNs : persistedEventNs;
        double gapSec;
        if (eventTsNs > 0L && prevEventNs > 0L && eventTsNs > prevEventNs) {
            gapSec = Math.max(0.25, (eventTsNs - prevEventNs) / 1_000_000_000.0);
        } else {
            long persistedPrevTs = prefs.getLong(KEY_LAST_RAW_TS, 0L);
            long prevTs = lastSensorEventMs > 0L ? lastSensorEventMs : persistedPrevTs;
            long gapMs = prevTs > 0L ? Math.max(250L, nowMs - prevTs) : 60000L;
            gapSec = gapMs / 1000.0;
        }
        lastSensorEventMs = nowMs;
        if (eventTsNs > 0L) lastSensorEventNs = eventTsNs;

        // Always advance lastRaw & timestamps so rejected charging/vibration/shake/transit bursts are permanently ignored
        prefs.edit()
                .putLong(KEY_LAST_RAW, raw)
                .putLong(KEY_LAST_RAW_TS, nowMs)
                .putLong(KEY_LAST_RAW_EVENT_NS, eventTsNs)
                .apply();

        // Strictly block step counting while device is charging (AC / USB / wireless / dock)
        if (isDevicePluggedIn()) {
            recordRejected((int) Math.min(deltaLong, 9999L));
            prefs.edit().putLong(KEY_BASELINE_RAW, raw - prefs.getInt(KEY_DAILY_STEPS, 0)).apply();
            resetGaitRuntime();
            updateNotificationIfNeeded(false, Boolean.TRUE);
            notifyListener();
            return;
        }

        // Block step counting while Google Play Services detects active vehicle or bicycle transit
        clearTransitIfStale(this, prefs);
        if (prefs.getBoolean(KEY_IN_TRANSIT, false)) {
            recordRejected((int) Math.min(deltaLong, 9999L));
            prefs.edit().putLong(KEY_BASELINE_RAW, raw - prefs.getInt(KEY_DAILY_STEPS, 0)).apply();
            resetGaitRuntime();
            notifyListener();
            return;
        }

        // Guard against impossible hardware burst jumps (engine vibration / corrupt flush)
        if (deltaLong > MAX_WAKE_BATCH_STEPS) {
            recordRejected((int) Math.min(deltaLong, 9999L));
            prefs.edit().putLong(KEY_BASELINE_RAW, raw - prefs.getInt(KEY_DAILY_STEPS, 0)).apply();
            resetGaitRuntime();
            notifyListener();
            return;
        }

        int delta = (int) deltaLong;

        // Case A: Real-time or short screen-off window (<= 20s) -> strict cadence & anti-shake check
        if (gapSec <= REALTIME_WINDOW_SEC) {
            double rate = delta / Math.max(0.5, gapSec);

            // Reject abnormally fast bursts (> 180 spm) caused by hand shaking, rattling, or vehicle vibrations
            if (rate > MAX_WALK_RATE_SPS && delta >= 3) {
                recordRejected(delta);
                resetGaitRuntime();
                notifyListener();
                return;
            }

            if (walkingBoutConfirmed) {
                // Rolling anti-shake check even during a confirmed walking bout
                if (sumStepsInShakeWindow(nowMs) + delta > MAX_STEPS_IN_SHAKE_WINDOW) {
                    recordRejected(delta);
                    resetGaitRuntime();
                    notifyListener();
                    return;
                }
                recordRecentBurst(nowMs, delta);
                commitValidatedSteps(delta, nowMs);
            } else {
                // Gate unconfirmed isolated movements (picking up phone, bumps, sitting down)
                if (pendingStepsBuffer == 0) {
                    pendingStartMs = nowMs;
                    pendingStartNs = eventTsNs;
                }
                pendingLastMs = nowMs;
                pendingStepsBuffer += delta;

                double windowSec;
                if (eventTsNs > 0L && pendingStartNs > 0L && eventTsNs >= pendingStartNs) {
                    windowSec = (eventTsNs - pendingStartNs) / 1_000_000_000.0;
                } else {
                    windowSec = Math.max(0.0, (nowMs - pendingStartMs) / 1000.0);
                }

                if (pendingStepsBuffer >= MIN_CONFIRM_STEPS && windowSec >= MIN_CONFIRM_WINDOW_SEC) {
                    double burstRate = pendingStepsBuffer / windowSec;
                    if (burstRate >= MIN_WALK_RATE_SPS && burstRate <= MAX_WALK_RATE_SPS) {
                        walkingBoutConfirmed = true;
                        recordRecentBurst(nowMs, pendingStepsBuffer);
                        commitValidatedSteps(pendingStepsBuffer, nowMs);
                    } else {
                        // Irregular / too-slow / too-fast burst -> reject as handling or shake
                        recordRejected(pendingStepsBuffer);
                    }
                    pendingStepsBuffer = 0;
                    pendingStartMs = 0L;
                    pendingStartNs = 0L;
                    pendingLastMs = 0L;
                } else if (pendingStepsBuffer >= MIN_CONFIRM_STEPS && windowSec < MIN_CONFIRM_WINDOW_SEC) {
                    // Sudden multi-step spike in under 2.5s (sensor flush / shake / pickup) -> reject immediately
                    recordRejected(pendingStepsBuffer);
                    pendingStepsBuffer = 0;
                    pendingStartMs = 0L;
                    pendingStartNs = 0L;
                    pendingLastMs = 0L;
                }
            }
        } else {
            // Case B: Screen-off / Doze batch (> 20s between hardware sensor events)
            // Uses hardware monotonic gapSec and supports full real walks up to 4,000 steps per flush
            long maxPlausible = Math.round(gapSec * MAX_WAKE_RATE_SPS);
            if (delta < MIN_WAKE_BATCH_STEPS) {
                // Small wake-up drift (picking up phone from table) -> NOT walking
                recordRejected(delta);
                resetGaitRuntime();
            } else if (delta <= maxPlausible) {
                // Sustained hardware-verified walking batch during screen-off
                walkingBoutConfirmed = true;
                recordRecentBurst(nowMs, delta);
                commitValidatedSteps(delta, nowMs);
            } else {
                // Physically impossible average speed during gap -> vibration / shake / corrupt flush
                recordRejected(delta);
                resetGaitRuntime();
            }
        }

        // Keep baseline strictly aligned with validated daily total
        int validatedDaily = prefs.getInt(KEY_DAILY_STEPS, 0);
        prefs.edit().putLong(KEY_BASELINE_RAW, raw - validatedDaily).apply();

        updateNotificationIfNeeded(false, Boolean.FALSE);
        notifyListener();
    }

    private void handleStepDetectorEvent(float value, long nowMs, long eventTsNs) {
        if (value < 1.0f) return;

        // Strictly block step counting while charging
        if (isDevicePluggedIn()) {
            recordRejected(1);
            resetGaitRuntime();
            updateNotificationIfNeeded(false, Boolean.TRUE);
            notifyListener();
            return;
        }

        clearTransitIfStale(this, prefs);
        if (prefs.getBoolean(KEY_IN_TRANSIT, false)) {
            recordRejected(1);
            resetGaitRuntime();
            notifyListener();
            return;
        }

        if (detectorLastCandidateMs == 0L) {
            detectorLastCandidateMs = nowMs;
            pendingStartMs = nowMs;
            pendingStartNs = eventTsNs;
            pendingLastMs = nowMs;
            pendingStepsBuffer = 1;
            detectorIntervalCount = 0;
            detectorShakeStrikes = 0;
            notifyListener();
            return;
        }

        long interval = nowMs - detectorLastCandidateMs;
        if (interval < DETECTOR_MIN_INTERVAL_MS) {
            // Double-bounce / rapid shake spike -> reject; repeated spikes break confirmed bout
            recordRejected(1);
            if (walkingBoutConfirmed) {
                detectorShakeStrikes += 1;
                if (detectorShakeStrikes >= DETECTOR_MAX_SHAKE_STRIKES) {
                    resetGaitRuntime();
                    notifyListener();
                }
            }
            return;
        }
        detectorShakeStrikes = 0;

        if (interval > DETECTOR_MAX_INTERVAL_MS) {
            if (!walkingBoutConfirmed && pendingStepsBuffer > 0) {
                recordRejected(pendingStepsBuffer);
            }
            walkingBoutConfirmed = false;
            detectorLastCandidateMs = nowMs;
            pendingStartMs = nowMs;
            pendingStartNs = eventTsNs;
            pendingLastMs = nowMs;
            pendingStepsBuffer = 1;
            detectorIntervalCount = 0;
            notifyListener();
            return;
        }

        detectorLastCandidateMs = nowMs;
        pendingLastMs = nowMs;

        // Require consistent walking cadence across recent strides (anti-shake)
        if (detectorIntervalCount >= 2) {
            double sum = 0.0;
            for (int i = 0; i < detectorIntervalCount; i++) sum += detectorIntervals[i];
            double avg = sum / detectorIntervalCount;
            if (Math.abs(interval - avg) / avg > DETECTOR_VARIANCE_RATIO) {
                if (!walkingBoutConfirmed && pendingStepsBuffer > 0) {
                    recordRejected(pendingStepsBuffer);
                }
                walkingBoutConfirmed = false;
                pendingStepsBuffer = 1;
                pendingStartMs = nowMs;
                pendingStartNs = eventTsNs;
                pendingLastMs = nowMs;
                detectorIntervalCount = 0;
                notifyListener();
                return;
            }
        }

        if (detectorIntervalCount < detectorIntervals.length) {
            detectorIntervals[detectorIntervalCount++] = interval;
        } else {
            System.arraycopy(detectorIntervals, 1, detectorIntervals, 0, detectorIntervals.length - 1);
            detectorIntervals[detectorIntervals.length - 1] = interval;
        }

        if (!walkingBoutConfirmed) {
            pendingStepsBuffer += 1;
            if (pendingStepsBuffer >= MIN_CONFIRM_STEPS) {
                double windowSec = Math.max(0.0, (nowMs - pendingStartMs) / 1000.0);
                double burstRate = windowSec > 0.0 ? pendingStepsBuffer / windowSec : 99.0;
                if (windowSec >= MIN_CONFIRM_WINDOW_SEC && burstRate >= MIN_WALK_RATE_SPS && burstRate <= MAX_WALK_RATE_SPS) {
                    walkingBoutConfirmed = true;
                    commitValidatedSteps(pendingStepsBuffer, nowMs);
                } else {
                    recordRejected(pendingStepsBuffer);
                }
                pendingStepsBuffer = 0;
                pendingStartMs = 0L;
                pendingStartNs = 0L;
                pendingLastMs = 0L;
            }
        } else {
            commitValidatedSteps(1, nowMs);
        }

        updateNotificationIfNeeded(false, Boolean.FALSE);
        notifyListener();
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        // Hardware step sensors do not require runtime recalibration
    }

    private void updateNotificationIfNeeded(boolean force, @Nullable Boolean overrideCharging) {
        long now = System.currentTimeMillis();
        int steps = prefs.getInt(KEY_DAILY_STEPS, 0);
        int goal = Math.max(500, prefs.getInt(KEY_DAILY_GOAL, 10000));
        clearTransitIfStale(this, prefs);
        boolean inTransit = prefs.getBoolean(KEY_IN_TRANSIT, false);
        boolean charging = overrideCharging != null ? overrideCharging : isDevicePluggedIn();

        if (!force
                && goal == lastNotificationGoal
                && inTransit == lastNotificationTransit
                && charging == lastNotificationCharging
                && Math.abs(steps - lastNotificationSteps) < 5
                && (now - lastNotificationUpdateMs) < 25000L) {
            return;
        }

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        ensureChannels(this, nm);

        nm.notify(NOTIFICATION_ID, buildLiveNotification(overrideCharging));
        lastNotificationUpdateMs = now;
        lastNotificationSteps = steps;
        lastNotificationGoal = goal;
        lastNotificationTransit = inTransit;
        lastNotificationCharging = charging;
    }

    private Notification buildLiveNotification(@Nullable Boolean overrideCharging) {
        int steps = prefs.getInt(KEY_DAILY_STEPS, 0);
        int goal = Math.max(500, prefs.getInt(KEY_DAILY_GOAL, 10000));
        float heightCm = prefs.getFloat(KEY_HEIGHT_CM, 175f);
        float weightKg = prefs.getFloat(KEY_WEIGHT_KG, 75f);
        float customStride = prefs.getFloat(KEY_STRIDE_M, 0f);
        clearTransitIfStale(this, prefs);
        boolean inTransit = prefs.getBoolean(KEY_IN_TRANSIT, false);
        boolean charging = overrideCharging != null ? overrideCharging : isDevicePluggedIn();
        String transitType = prefs.getString(KEY_TRANSIT_TYPE, "none");

        double strideM = (customStride >= 0.40f && customStride <= 1.40f)
                ? customStride
                : (heightCm > 0f ? (heightCm * 0.415) / 100.0 : 0.74);
        double distanceKm = Math.round(((steps * strideM) / 1000.0) * 100.0) / 100.0;
        int calories = (int) Math.round(distanceKm * (weightKg > 0f ? weightKg : 75f) * 0.75);
        int pct = Math.min(100, Math.round((steps * 100f) / goal));

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
                this,
                100,
                openIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        String formattedSteps = String.format(Locale.FRANCE, "%,d", steps);
        String formattedGoal = String.format(Locale.FRANCE, "%,d", goal);
        String title;
        String body;
        if (charging) {
            title = formattedSteps + " / " + formattedGoal + " pas (En charge)";
            body = "Comptage bloqué pendant la charge · " + calories + " kcal";
        } else if (inTransit) {
            String transitLabel = "bicycle".equals(transitType) ? "Vélo détecté" : "Véhicule détecté";
            title = formattedSteps + " / " + formattedGoal + " pas (" + transitLabel + ")";
            body = "Comptage bloqué pendant le trajet · " + calories + " kcal";
        } else {
            title = formattedSteps + " / " + formattedGoal + " pas";
            body = calories + " kcal (" + pct + "% de l’objectif)";
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(resolveSmallIcon(this))
                .setContentTitle(title)
                .setContentText(body)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setProgress(goal, Math.min(steps, goal), false)
                .setContentIntent(contentPi);

        if (inTransit && !charging) {
            Intent clearIntent = new Intent(this, PedometerForegroundService.class);
            clearIntent.setAction(ACTION_CLEAR_TRANSIT);
            PendingIntent clearPi = PendingIntent.getService(
                    this,
                    CLEAR_TRANSIT_PENDING_INTENT_CODE,
                    clearIntent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            );
            builder.addAction(0, "Pas en trajet", clearPi);
        }

        return builder.build();
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        cancelTransitVerification();
        handler.removeCallbacks(expiryRunnable);
        cancelMidnightRolloverAlarm();
        unregisterSensor();
        unregisterActivityTransitions();
        if (dateReceiverRegistered) {
            try {
                unregisterReceiver(dateReceiver);
            } catch (Exception ignored) {
            }
            dateReceiverRegistered = false;
        }
        if (powerReceiverRegistered) {
            try {
                unregisterReceiver(powerReceiver);
            } catch (Exception ignored) {
            }
            powerReceiverRegistered = false;
        }
        if (midnightReceiverRegistered) {
            try {
                unregisterReceiver(midnightReceiver);
            } catch (Exception ignored) {
            }
            midnightReceiverRegistered = false;
        }
        notifyListener();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
