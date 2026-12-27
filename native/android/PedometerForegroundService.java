package com.kinetik.app;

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

    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_DATE_YMD = "date_ymd";
    private static final String KEY_DAILY_STEPS = "daily_steps";
    private static final String KEY_ACTIVE_SEC = "active_sec";
    private static final String KEY_LAST_STEP_TS = "last_step_ts";
    private static final String KEY_BASELINE_RAW = "baseline_raw";
    private static final String KEY_LAST_RAW = "last_raw";
    private static final String KEY_LAST_RAW_TS = "last_raw_ts";
    private static final String KEY_HAS_BASELINE = "has_baseline";
    private static final String KEY_DAILY_GOAL = "daily_goal";
    private static final String KEY_HEIGHT_CM = "height_cm";
    private static final String KEY_WEIGHT_KG = "weight_kg";
    private static final String KEY_STRIDE_M = "stride_m";
    private static final String KEY_IN_TRANSIT = "in_transit";
    private static final String KEY_TRANSIT_TYPE = "transit_type";
    private static final String KEY_PENDING_ROLLOVERS = "pending_rollovers";
    private static final String KEY_LAST_ROLLED_DATE = "last_rolled_date";
    private static final String KEY_REJECTED_COUNT = "rejected_count";
    private static final int TRANSITION_PENDING_INTENT_CODE = 4210;

    // High-accuracy anti-vibration / anti-handling constants
    private static final int MIN_CONFIRM_STEPS = 10;          // require 10 consistent steps before counting
    private static final int MIN_WAKE_BATCH_STEPS = 15;       // require >=15 steps after >20s Doze/screen-off gap
    private static final int MIN_CHARGING_BURST_STEPS = 25;   // reject small bumps/handling while plugged in (USB/AC/wireless/dock)
    private static final double MIN_CONFIRM_WINDOW_SEC = 3.0; // reject instant single/double-event bursts
    private static final double MIN_WALK_RATE_SPS = 0.65;     // ~39 steps/min floor
    private static final double MAX_WALK_RATE_SPS = 3.30;     // ~198 steps/min ceiling (rejects vibrations/shaking)
    private static final long PENDING_IDLE_TIMEOUT_MS = 6000L;// 6s gap between pending events resets unconfirmed buffer
    private static final long BOUT_TIMEOUT_MS = 14000L;       // 14s stillness ends the confirmed walking bout
    private static final long REALTIME_WINDOW_SEC = 20L;      // <=20s gaps use strict real-time cadence check
    private static final int MAX_WAKE_BATCH_STEPS = 400;      // hard cap for single wake-up sensor flush
    private static final long DETECTOR_MIN_INTERVAL_MS = 320L;
    private static final long DETECTOR_MAX_INTERVAL_MS = 1700L;
    private static final double DETECTOR_VARIANCE_RATIO = 0.36;

    public interface StepListener {
        void onStateChanged();
    }

    private static volatile boolean isRunning = false;
    private static volatile String activeSensorType = "none";
    private static volatile int pendingStepsBuffer = 0;
    private static volatile boolean walkingBoutConfirmed = false;
    private static WeakReference<StepListener> listenerRef = new WeakReference<>(null);

    private SensorManager sensorManager;
    private Sensor stepSensor;
    private boolean usingCounterSensor = false;
    private SharedPreferences prefs;

    // Runtime gait-validation buffer (not persisted across crashes; prevents unconfirmed noise from sticking)
    private long lastSensorEventMs = 0L;
    private long lastConfirmedStepMs = 0L;
    private long pendingStartMs = 0L;
    private long pendingLastMs = 0L;
    private long detectorLastCandidateMs = 0L;
    private final long[] detectorIntervals = new long[8];
    private int detectorIntervalCount = 0;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private long lastNotificationUpdateMs = 0L;
    private int lastNotificationSteps = -1;
    private boolean lastNotificationTransit = false;
    private boolean dateReceiverRegistered = false;
    private boolean activityTransitionsRegistered = false;
    private PendingIntent transitionPendingIntent;

    private final Runnable tickRunnable = new Runnable() {
        @Override
        public void run() {
            if (!isRunning) return;
            checkAndRolloverIfNeeded(true);
            expireStaleGaitBuffers(System.currentTimeMillis());
            updateNotificationIfNeeded(false);
            handler.postDelayed(this, 15000L);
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
                updateNotificationIfNeeded(true);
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

    public static void setTransitState(Context context, boolean inTransit, String transitType) {
        SharedPreferences p = getPrefs(context);
        boolean prev = p.getBoolean(KEY_IN_TRANSIT, false);
        String nextType = (transitType != null && !transitType.isEmpty()) ? transitType : "none";
        p.edit()
                .putBoolean(KEY_IN_TRANSIT, inTransit)
                .putString(KEY_TRANSIT_TYPE, inTransit ? nextType : "none")
                .apply();
        if (inTransit) {
            pendingStepsBuffer = 0;
            walkingBoutConfirmed = false;
        }
        if (prev != inTransit) {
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
                .putLong(KEY_LAST_STEP_TS, 0L);
        if (lastRaw >= 0L) {
            ed.putLong(KEY_BASELINE_RAW, lastRaw).putBoolean(KEY_HAS_BASELINE, true);
        } else {
            ed.putBoolean(KEY_HAS_BASELINE, false);
        }
        ed.apply();
        pendingStepsBuffer = 0;
        walkingBoutConfirmed = false;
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
                .putLong(KEY_LAST_STEP_TS, 0L);

        if (lastRaw >= 0L) {
            ed.putLong(KEY_BASELINE_RAW, lastRaw).putBoolean(KEY_HAS_BASELINE, true);
        } else {
            ed.putBoolean(KEY_HAS_BASELINE, false);
        }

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

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_RESET_TODAY.equals(action)) {
            resetTodayInPrefs(this);
            lastSensorEventMs = 0L;
            lastConfirmedStepMs = 0L;
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            detectorLastCandidateMs = 0L;
            detectorIntervalCount = 0;
            updateNotificationIfNeeded(true);
            notifyListener();
            return START_STICKY;
        }

        if (ACTION_REFRESH.equals(action)) {
            checkAndRolloverIfNeeded(true);
            if (!isRunning) {
                boolean startedFg = startForegroundSafe(buildLiveNotification());
                if (startedFg) {
                    isRunning = true;
                    registerSensor();
                    handler.removeCallbacks(tickRunnable);
                    handler.postDelayed(tickRunnable, 15000L);
                }
            } else {
                updateNotificationIfNeeded(true);
            }
            notifyListener();
            return START_STICKY;
        }

        // Always-on START (or system restart via START_STICKY with null intent)
        prefs.edit().putBoolean(KEY_ENABLED, true).apply();
        checkAndRolloverIfNeeded(true);
        boolean startedFg = startForegroundSafe(buildLiveNotification());
        if (!startedFg) {
            isRunning = false;
            stopSelf();
            notifyListener();
            return START_NOT_STICKY;
        }

        isRunning = true;
        registerSensor();
        registerActivityTransitions();
        handler.removeCallbacks(tickRunnable);
        handler.postDelayed(tickRunnable, 15000L);
        notifyListener();
        return START_STICKY;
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
        sensorManager.registerListener(this, stepSensor, SensorManager.SENSOR_DELAY_NORMAL);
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
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            lastConfirmedStepMs = 0L;
            detectorLastCandidateMs = 0L;
            detectorIntervalCount = 0;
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
            pendingLastMs = 0L;
            detectorIntervalCount = 0;
            changed = true;
        }
        if (walkingBoutConfirmed && lastConfirmedStepMs > 0L && (nowMs - lastConfirmedStepMs) > BOUT_TIMEOUT_MS) {
            walkingBoutConfirmed = false;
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
        expireStaleGaitBuffers(nowMs);

        if (usingCounterSensor) {
            handleStepCounterEvent(Math.round(event.values[0]), nowMs);
        } else {
            handleStepDetectorEvent(event.values[0], nowMs);
        }
    }

    private void handleStepCounterEvent(long raw, long nowMs) {
        if (raw < 0L) return;

        boolean hasBaseline = prefs.getBoolean(KEY_HAS_BASELINE, false);
        long lastRaw = prefs.getLong(KEY_LAST_RAW, raw);
        long baseline = prefs.getLong(KEY_BASELINE_RAW, raw);

        if (!hasBaseline) {
            // Anchor baseline on first reading so prior steps since boot are never counted
            prefs.edit()
                    .putLong(KEY_BASELINE_RAW, raw)
                    .putLong(KEY_LAST_RAW, raw)
                    .putLong(KEY_LAST_RAW_TS, nowMs)
                    .putBoolean(KEY_HAS_BASELINE, true)
                    .apply();
            lastSensorEventMs = nowMs;
            return;
        }

        if (raw < lastRaw) {
            // Phone rebooted: hardware counter reset to 0 — preserve today's validated steps and re-anchor
            int currentDaily = prefs.getInt(KEY_DAILY_STEPS, 0);
            prefs.edit()
                    .putLong(KEY_BASELINE_RAW, raw - currentDaily)
                    .putLong(KEY_LAST_RAW, raw)
                    .putLong(KEY_LAST_RAW_TS, nowMs)
                    .apply();
            pendingStepsBuffer = 0;
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            walkingBoutConfirmed = false;
            lastSensorEventMs = nowMs;
            return;
        }

        long deltaLong = raw - lastRaw;
        if (deltaLong <= 0L) {
            lastSensorEventMs = nowMs;
            prefs.edit().putLong(KEY_LAST_RAW_TS, nowMs).apply();
            return;
        }

        long persistedPrevTs = prefs.getLong(KEY_LAST_RAW_TS, 0L);
        long prevTs = lastSensorEventMs > 0L ? lastSensorEventMs : persistedPrevTs;
        long gapMs = prevTs > 0L ? Math.max(500L, nowMs - prevTs) : 60000L;
        double gapSec = gapMs / 1000.0;
        lastSensorEventMs = nowMs;

        // Always advance lastRaw & timestamp so rejected vibration/handling/transit bursts are permanently ignored
        prefs.edit()
                .putLong(KEY_LAST_RAW, raw)
                .putLong(KEY_LAST_RAW_TS, nowMs)
                .apply();

        // Block step counting while Google Play Services detects vehicle or bicycle transit
        if (prefs.getBoolean(KEY_IN_TRANSIT, false)) {
            if (deltaLong > 0L) {
                recordRejected((int) Math.min(deltaLong, 9999L));
            }
            prefs.edit().putLong(KEY_BASELINE_RAW, raw - prefs.getInt(KEY_DAILY_STEPS, 0)).apply();
            pendingStepsBuffer = 0;
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            walkingBoutConfirmed = false;
            notifyListener();
            return;
        }

        // Guard against impossible hardware burst jumps (engine vibration / corrupt flush)
        if (deltaLong > MAX_WAKE_BATCH_STEPS) {
            recordRejected((int) Math.min(deltaLong, 9999L));
            prefs.edit().putLong(KEY_BASELINE_RAW, raw - prefs.getInt(KEY_DAILY_STEPS, 0)).apply();
            pendingStepsBuffer = 0;
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            walkingBoutConfirmed = false;
            notifyListener();
            return;
        }

        // Reject small bursts triggered while plugged in by cable/USB/AC/wireless/dock (pickup / desk handling)
        if (!walkingBoutConfirmed && isDevicePluggedIn() && deltaLong < MIN_CHARGING_BURST_STEPS) {
            recordRejected((int) deltaLong);
            prefs.edit().putLong(KEY_BASELINE_RAW, raw - prefs.getInt(KEY_DAILY_STEPS, 0)).apply();
            pendingStepsBuffer = 0;
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            notifyListener();
            return;
        }

        int delta = (int) deltaLong;

        // Case A: Real-time or short screen-off window (<= 20s) -> strict cadence & anti-vibration check
        if (gapSec <= REALTIME_WINDOW_SEC) {
            double rate = delta / Math.max(1.0, gapSec);

            // Reject abnormally fast bursts (> 198 spm) caused by shaking, rattling, or vehicle vibrations
            if (rate > MAX_WALK_RATE_SPS && delta >= 3) {
                recordRejected(delta);
                pendingStepsBuffer = 0;
                pendingStartMs = 0L;
                pendingLastMs = 0L;
                walkingBoutConfirmed = false;
                notifyListener();
                return;
            }

            if (walkingBoutConfirmed) {
                // Already in verified walking bout: accept steady strides
                commitValidatedSteps(delta, nowMs);
            } else {
                // Gate unconfirmed isolated movements (picking up phone, bumps, sitting down)
                if (pendingStepsBuffer == 0) {
                    pendingStartMs = nowMs;
                }
                pendingLastMs = nowMs;
                pendingStepsBuffer += delta;

                double windowSec = Math.max(0.0, (nowMs - pendingStartMs) / 1000.0);

                if (pendingStepsBuffer >= MIN_CONFIRM_STEPS && windowSec >= MIN_CONFIRM_WINDOW_SEC) {
                    double burstRate = pendingStepsBuffer / windowSec;
                    if (burstRate >= MIN_WALK_RATE_SPS && burstRate <= MAX_WALK_RATE_SPS) {
                        walkingBoutConfirmed = true;
                        commitValidatedSteps(pendingStepsBuffer, nowMs);
                    } else {
                        // Irregular/too-slow or too-fast burst -> reject as handling/vibration noise
                        recordRejected(pendingStepsBuffer);
                    }
                    pendingStepsBuffer = 0;
                    pendingStartMs = 0L;
                    pendingLastMs = 0L;
                } else if (pendingStepsBuffer >= MIN_CONFIRM_STEPS && windowSec < MIN_CONFIRM_WINDOW_SEC) {
                    // Sudden multi-step spike in under 3s (sensor flush / shake / pickup) -> reject immediately
                    recordRejected(pendingStepsBuffer);
                    pendingStepsBuffer = 0;
                    pendingStartMs = 0L;
                    pendingLastMs = 0L;
                }
            }
        } else {
            // Case B: Long Doze / screen-off wake-up (> 20s)
            long maxPlausible = Math.round(gapSec * 3.0);
            if (delta < MIN_WAKE_BATCH_STEPS) {
                // Small wake-up drift (1-14 ticks over > 20s, e.g. charging/unplugging/pickup) -> NOT walking
                recordRejected(delta);
                pendingStepsBuffer = 0;
                pendingStartMs = 0L;
                pendingLastMs = 0L;
                walkingBoutConfirmed = false;
            } else if (delta <= maxPlausible) {
                // Sustained hardware-verified walking batch during screen-off
                walkingBoutConfirmed = true;
                commitValidatedSteps(delta, nowMs);
            } else {
                recordRejected(delta);
                pendingStartMs = 0L;
                pendingLastMs = 0L;
                walkingBoutConfirmed = false;
            }
        }

        // Keep baseline strictly aligned with validated daily total + unconfirmed buffer
        int validatedDaily = prefs.getInt(KEY_DAILY_STEPS, 0);
        prefs.edit().putLong(KEY_BASELINE_RAW, raw - validatedDaily).apply();

        updateNotificationIfNeeded(false);
        notifyListener();
    }

    private void handleStepDetectorEvent(float value, long nowMs) {
        if (value < 1.0f) return;
        if (prefs.getBoolean(KEY_IN_TRANSIT, false)) {
            recordRejected(1);
            pendingStepsBuffer = 0;
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            walkingBoutConfirmed = false;
            notifyListener();
            return;
        }

        if (!walkingBoutConfirmed && isDevicePluggedIn()) {
            recordRejected(1);
            pendingStepsBuffer = 0;
            pendingStartMs = 0L;
            pendingLastMs = 0L;
            detectorIntervalCount = 0;
            notifyListener();
            return;
        }

        if (detectorLastCandidateMs == 0L) {
            detectorLastCandidateMs = nowMs;
            pendingStartMs = nowMs;
            pendingLastMs = nowMs;
            pendingStepsBuffer = 1;
            detectorIntervalCount = 0;
            notifyListener();
            return;
        }

        long interval = nowMs - detectorLastCandidateMs;
        if (interval < DETECTOR_MIN_INTERVAL_MS) {
            // Double-bounce / vibration spike -> ignore
            recordRejected(1);
            return;
        }

        if (interval > DETECTOR_MAX_INTERVAL_MS) {
            if (!walkingBoutConfirmed && pendingStepsBuffer > 0) {
                recordRejected(pendingStepsBuffer);
            }
            walkingBoutConfirmed = false;
            detectorLastCandidateMs = nowMs;
            pendingStartMs = nowMs;
            pendingLastMs = nowMs;
            pendingStepsBuffer = 1;
            detectorIntervalCount = 0;
            notifyListener();
            return;
        }

        detectorLastCandidateMs = nowMs;
        pendingLastMs = nowMs;

        // Require consistent walking cadence across recent strides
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
                walkingBoutConfirmed = true;
                commitValidatedSteps(pendingStepsBuffer, nowMs);
                pendingStepsBuffer = 0;
                pendingStartMs = 0L;
                pendingLastMs = 0L;
            }
        } else {
            commitValidatedSteps(1, nowMs);
        }

        updateNotificationIfNeeded(false);
        notifyListener();
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        // Hardware step sensors do not require runtime recalibration
    }

    private void updateNotificationIfNeeded(boolean force) {
        long now = System.currentTimeMillis();
        int steps = prefs.getInt(KEY_DAILY_STEPS, 0);
        boolean inTransit = prefs.getBoolean(KEY_IN_TRANSIT, false);

        if (!force
                && inTransit == lastNotificationTransit
                && Math.abs(steps - lastNotificationSteps) < 5
                && (now - lastNotificationUpdateMs) < 25000L) {
            return;
        }

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        ensureChannels(this, nm);

        nm.notify(NOTIFICATION_ID, buildLiveNotification());
        lastNotificationUpdateMs = now;
        lastNotificationSteps = steps;
        lastNotificationTransit = inTransit;
    }

    private Notification buildLiveNotification() {
        int steps = prefs.getInt(KEY_DAILY_STEPS, 0);
        int goal = Math.max(500, prefs.getInt(KEY_DAILY_GOAL, 10000));
        float heightCm = prefs.getFloat(KEY_HEIGHT_CM, 175f);
        float weightKg = prefs.getFloat(KEY_WEIGHT_KG, 75f);
        float customStride = prefs.getFloat(KEY_STRIDE_M, 0f);
        boolean inTransit = prefs.getBoolean(KEY_IN_TRANSIT, false);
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
        String formattedDist = String.format(Locale.FRANCE, "%.2f", distanceKm);
        String transitLabel = "bicycle".equals(transitType) ? "Vélo détecté" : "Véhicule détecté";
        String title = inTransit
                ? "Kinetik · " + formattedSteps + " pas (" + transitLabel + ")"
                : "Kinetik · " + formattedSteps + " pas (actif 24/7)";
        String body = inTransit
                ? "Comptage bloqué pendant le trajet · " + formattedDist + " km · " + calories + " kcal"
                : formattedDist + " km · " + calories + " kcal (" + pct + "% de l’objectif)";

        return new NotificationCompat.Builder(this, CHANNEL_ID)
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
                .setContentIntent(contentPi)
                .build();
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        handler.removeCallbacks(tickRunnable);
        unregisterSensor();
        unregisterActivityTransitions();
        if (dateReceiverRegistered) {
            try {
                unregisterReceiver(dateReceiver);
            } catch (Exception ignored) {
            }
            dateReceiverRegistered = false;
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
