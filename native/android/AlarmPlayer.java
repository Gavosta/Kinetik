package com.kinetik.app;

import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;

/**
 * Plays alarm audio/vibration and wakes the screen directly without posting
 * any foreground-service notification.
 */
public final class AlarmPlayer {
    public static final String LEGACY_CHANNEL_ID = "kinetik_native_alarms";
    public static final String LEGACY_SILENT_CHANNEL_ID = "kinetik_native_alarms_silent";
    public static final int LEGACY_NOTIFICATION_ID = 42001;
    private static final long MAX_RING_DURATION_MS = 180_000L; // 3 min safety cap
    private static final long SCREEN_WAKE_MS = MAX_RING_DURATION_MS + 10_000L;

    public interface AutoStopListener {
        void onAutoStop();
    }

    private static final Object LOCK = new Object();
    private static final Handler HANDLER = new Handler(Looper.getMainLooper());

    private static volatile boolean running = false;
    private static volatile String activeAlarmId = null;
    private static MediaPlayer mediaPlayer;
    private static Vibrator vibrator;
    private static PowerManager.WakeLock partialWakeLock;
    private static PowerManager.WakeLock screenWakeLock;
    private static Runnable rampRunnable;
    private static Runnable capRunnable;
    private static AutoStopListener autoStopListener;
    private static float targetVolume = 0.9f;
    private static boolean progressiveVolume = false;
    private static long ringStartMs = 0L;

    private AlarmPlayer() {
    }

    public static boolean isRunning() {
        return running;
    }

    public static String getActiveAlarmId() {
        return activeAlarmId;
    }

    public static void setAutoStopListener(AutoStopListener listener) {
        synchronized (LOCK) {
            autoStopListener = listener;
        }
    }

    public static void clearAutoStopListener(AutoStopListener listener) {
        synchronized (LOCK) {
            if (autoStopListener == listener) {
                autoStopListener = null;
            }
        }
    }

    /** Removes any lingering notification and old alarm notification channels. */
    public static void cancelLegacyNotification(Context context) {
        if (context == null) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            nm.cancel(LEGACY_NOTIFICATION_ID);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    nm.deleteNotificationChannel(LEGACY_CHANNEL_ID);
                } catch (Exception ignored) {
                }
                try {
                    nm.deleteNotificationChannel(LEGACY_SILENT_CHANNEL_ID);
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }
    }

    /** Wakes the display immediately so the lock-screen alarm UI is visible right away. */
    @SuppressWarnings("deprecation")
    public static void wakeScreen(Context context) {
        if (context == null) return;
        synchronized (LOCK) {
            try {
                PowerManager pm = (PowerManager) context.getApplicationContext().getSystemService(Context.POWER_SERVICE);
                if (pm == null) return;
                if (partialWakeLock == null || !partialWakeLock.isHeld()) {
                    partialWakeLock = pm.newWakeLock(
                            PowerManager.PARTIAL_WAKE_LOCK,
                            "kinetik:alarm_partial_wakelock"
                    );
                    partialWakeLock.setReferenceCounted(false);
                    partialWakeLock.acquire(SCREEN_WAKE_MS);
                }
                if (screenWakeLock == null || !screenWakeLock.isHeld()) {
                    screenWakeLock = pm.newWakeLock(
                            PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                                    | PowerManager.ACQUIRE_CAUSES_WAKEUP
                                    | PowerManager.ON_AFTER_RELEASE,
                            "kinetik:alarm_screen_wakelock"
                    );
                    screenWakeLock.setReferenceCounted(false);
                    screenWakeLock.acquire(SCREEN_WAKE_MS);
                }
            } catch (Exception ignored) {
            }
        }
    }

    public static void start(Context context, JSONObject alarm) {
        if (context == null || alarm == null) return;
        Context appCtx = context.getApplicationContext();
        cancelLegacyNotification(appCtx);

        synchronized (LOCK) {
            String alarmId = alarm.optString("id", "alarm");
            if (running && alarmId.equals(activeAlarmId) && mediaPlayer != null) {
                wakeScreen(appCtx);
                return;
            }
            stopLocked();

            activeAlarmId = alarmId;
            running = true;
            targetVolume = (float) Math.max(0.05, Math.min(1.0, alarm.optDouble("volume", 0.9)));
            progressiveVolume = alarm.optBoolean("progressiveVolume", false);
            boolean vibrateEnabled = alarm.optBoolean("vibrate", true);

            wakeScreen(appCtx);
            startSoundLocked(appCtx, alarm);
            if (vibrateEnabled) {
                startVibrationLocked(appCtx);
            }
            scheduleAutoStopLocked();
        }
    }

    public static void stop() {
        synchronized (LOCK) {
            stopLocked();
        }
    }

    private static void startSoundLocked(Context context, JSONObject alarm) {
        stopSoundLocked();
        boolean playedCustom = false;
        String soundId = alarm.optString("soundId", "classic");

        if ("custom".equals(soundId)) {
            String customKey = alarm.optString("customSoundKey", "").trim();
            String lookupKey = customKey.isEmpty() ? "custom_alarm" : customKey;
            File customFile = AlarmScheduler.findCustomAudioFile(context, lookupKey);
            if (customFile != null && customFile.exists() && customFile.length() > 0) {
                FileInputStream fis = null;
                try {
                    MediaPlayer mp = new MediaPlayer();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        mp.setAudioAttributes(
                                new AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_ALARM)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                        .build()
                        );
                    }
                    fis = new FileInputStream(customFile);
                    mp.setDataSource(fis.getFD());
                    mp.setLooping(true);
                    float initialVol = progressiveVolume ? Math.min(0.15f, targetVolume) : targetVolume;
                    mp.setVolume(initialVol, initialVol);
                    mp.prepare();
                    mp.start();
                    mediaPlayer = mp;
                    playedCustom = true;
                } catch (Exception ignored) {
                    stopSoundLocked();
                } finally {
                    if (fis != null) {
                        try {
                            fis.close();
                        } catch (Exception ignored) {
                        }
                    }
                }
            }
        }

        if (!playedCustom) {
            try {
                Uri alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
                if (alarmUri == null) {
                    alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                }
                if (alarmUri == null) return;

                MediaPlayer mp = new MediaPlayer();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    mp.setAudioAttributes(
                            new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_ALARM)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                    .build()
                    );
                }
                mp.setDataSource(context, alarmUri);
                mp.setLooping(true);
                float initialVol = progressiveVolume ? Math.min(0.15f, targetVolume) : targetVolume;
                mp.setVolume(initialVol, initialVol);
                mp.prepare();
                mp.start();
                mediaPlayer = mp;
            } catch (Exception ignored) {
                stopSoundLocked();
                return;
            }
        }

        if (progressiveVolume && mediaPlayer != null) {
            ringStartMs = System.currentTimeMillis();
            rampRunnable = new Runnable() {
                @Override
                public void run() {
                    synchronized (LOCK) {
                        if (!running || mediaPlayer == null) return;
                        float progress = Math.min(1f, (System.currentTimeMillis() - ringStartMs) / 25_000f);
                        float vol = 0.12f + (targetVolume - 0.12f) * progress;
                        try {
                            mediaPlayer.setVolume(vol, vol);
                        } catch (Exception ignored) {
                        }
                        if (progress < 1f) {
                            HANDLER.postDelayed(this, 1_000L);
                        }
                    }
                }
            };
            HANDLER.postDelayed(rampRunnable, 1_000L);
        }
    }

    private static void stopSoundLocked() {
        if (rampRunnable != null) {
            HANDLER.removeCallbacks(rampRunnable);
            rampRunnable = null;
        }
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) mediaPlayer.stop();
            } catch (Exception ignored) {
            }
            try {
                mediaPlayer.release();
            } catch (Exception ignored) {
            }
            mediaPlayer = null;
        }
    }

    @SuppressWarnings("deprecation")
    private static void startVibrationLocked(Context context) {
        stopVibrationLocked();
        try {
            vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            long[] pattern = new long[]{0, 450, 250, 450, 800};
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            } else {
                vibrator.vibrate(pattern, 0);
            }
        } catch (Exception ignored) {
        }
    }

    private static void stopVibrationLocked() {
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {
            }
            vibrator = null;
        }
    }

    private static void scheduleAutoStopLocked() {
        if (capRunnable != null) {
            HANDLER.removeCallbacks(capRunnable);
        }
        capRunnable = () -> {
            AutoStopListener listener;
            synchronized (LOCK) {
                stopLocked();
                listener = autoStopListener;
            }
            if (listener != null) {
                HANDLER.post(listener::onAutoStop);
            }
        };
        HANDLER.postDelayed(capRunnable, MAX_RING_DURATION_MS);
    }

    private static void stopLocked() {
        running = false;
        activeAlarmId = null;
        if (capRunnable != null) {
            HANDLER.removeCallbacks(capRunnable);
            capRunnable = null;
        }
        stopSoundLocked();
        stopVibrationLocked();
        if (screenWakeLock != null) {
            try {
                if (screenWakeLock.isHeld()) screenWakeLock.release();
            } catch (Exception ignored) {
            }
            screenWakeLock = null;
        }
        if (partialWakeLock != null) {
            try {
                if (partialWakeLock.isHeld()) partialWakeLock.release();
            } catch (Exception ignored) {
            }
            partialWakeLock = null;
        }
    }
}
