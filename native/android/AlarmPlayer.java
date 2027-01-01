package com.kinetik.app;

import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.media.ToneGenerator;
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
 * any foreground-service notification. Uses a 4-stage audio fallback chain:
 * custom audio -> MediaPlayer (ALARM/RINGTONE/NOTIFICATION) -> Ringtone -> ToneGenerator.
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
    private static volatile String activeAlarmJson = null;
    private static AudioManager audioManager;
    private static AudioFocusRequest audioFocusRequest;
    private static MediaPlayer mediaPlayer;
    private static Ringtone ringtone;
    private static ToneGenerator toneGenerator;
    private static Runnable toneRunnable;
    private static Vibrator vibrator;
    private static PowerManager.WakeLock partialWakeLock;
    private static PowerManager.WakeLock screenWakeLock;
    private static Runnable rampRunnable;
    private static Runnable capRunnable;
    private static AutoStopListener autoStopListener;
    private static float targetVolume = 0.9f;
    private static boolean progressiveVolume = false;
    private static boolean systemAlarmVolumeApplied = false;
    private static int previousAlarmStreamVolume = -1;
    private static long ringStartMs = 0L;

    private AlarmPlayer() {
    }

    public static boolean isRunning() {
        return running;
    }

    public static String getActiveAlarmId() {
        return activeAlarmId;
    }

    public static String getActiveAlarmJson() {
        return activeAlarmJson;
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
            boolean alreadyPlayingSound = mediaPlayer != null || ringtone != null || toneRunnable != null;
            if (running && alarmId.equals(activeAlarmId) && alreadyPlayingSound) {
                wakeScreen(appCtx);
                return;
            }
            stopLocked();

            activeAlarmId = alarmId;
            activeAlarmJson = alarm.toString();
            running = true;
            targetVolume = (float) Math.max(0.05, Math.min(1.0, alarm.optDouble("volume", 0.9)));
            progressiveVolume = alarm.optBoolean("progressiveVolume", false);
            boolean vibrateEnabled = alarm.optBoolean("vibrate", true);

            wakeScreen(appCtx);
            requestAlarmAudioFocusLocked(appCtx);
            applySystemAlarmVolumeLocked(appCtx, targetVolume);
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

    @SuppressWarnings("deprecation")
    private static void requestAlarmAudioFocusLocked(Context context) {
        try {
            audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                        .setAudioAttributes(attrs)
                        .setWillPauseWhenDucked(false)
                        .build();
                audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                audioManager.requestAudioFocus(
                        null,
                        AudioManager.STREAM_ALARM,
                        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE
                );
            }
        } catch (Exception ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private static void abandonAlarmAudioFocusLocked() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
                audioFocusRequest = null;
            } else {
                audioManager.abandonAudioFocus(null);
            }
        } catch (Exception ignored) {
        }
        audioManager = null;
    }

    private static void applySystemAlarmVolumeLocked(Context context, float level) {
        systemAlarmVolumeApplied = false;
        previousAlarmStreamVolume = -1;
        try {
            if (audioManager == null) {
                audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            }
            if (audioManager == null) return;
            int maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_ALARM);
            if (maxVol <= 0) return;
            int currentVol = audioManager.getStreamVolume(AudioManager.STREAM_ALARM);
            int desiredVol = Math.max(1, Math.min(maxVol, Math.round(maxVol * level)));
            previousAlarmStreamVolume = currentVol;
            audioManager.setStreamVolume(AudioManager.STREAM_ALARM, desiredVol, 0);
            systemAlarmVolumeApplied = (audioManager.getStreamVolume(AudioManager.STREAM_ALARM) == desiredVol);
        } catch (Exception ignored) {
            systemAlarmVolumeApplied = false;
        }
    }

    private static void restoreSystemAlarmVolumeLocked() {
        if (previousAlarmStreamVolume < 0 || audioManager == null) {
            previousAlarmStreamVolume = -1;
            systemAlarmVolumeApplied = false;
            return;
        }
        try {
            audioManager.setStreamVolume(AudioManager.STREAM_ALARM, previousAlarmStreamVolume, 0);
        } catch (Exception ignored) {
        }
        previousAlarmStreamVolume = -1;
        systemAlarmVolumeApplied = false;
    }

    private static float getPlayerFullGainLocked() {
        // Avoid double-attenuation when STREAM_ALARM itself was already set to targetVolume
        return systemAlarmVolumeApplied ? 1.0f : targetVolume;
    }

    private static float getPlayerInitialGainLocked() {
        float full = getPlayerFullGainLocked();
        return progressiveVolume ? Math.min(0.15f, full) : full;
    }

    private static boolean tryPlayUriWithMediaPlayerLocked(Context context, Uri uri, int contentType) {
        if (uri == null) return false;
        try {
            MediaPlayer mp = new MediaPlayer();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                mp.setAudioAttributes(
                        new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ALARM)
                                .setContentType(contentType)
                                .build()
                );
            } else {
                mp.setAudioStreamType(AudioManager.STREAM_ALARM);
            }
            mp.setDataSource(context, uri);
            mp.setLooping(true);
            float initialVol = getPlayerInitialGainLocked();
            mp.setVolume(initialVol, initialVol);
            mp.prepare();
            mp.start();
            mediaPlayer = mp;
            return true;
        } catch (Exception ignored) {
            stopSoundLocked();
            return false;
        }
    }

    private static boolean tryPlayUriWithRingtoneLocked(Context context, Uri uri) {
        if (uri == null) return false;
        try {
            Ringtone r = RingtoneManager.getRingtone(context, uri);
            if (r == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                r.setAudioAttributes(
                        new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ALARM)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                );
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                r.setLooping(true);
                r.setVolume(getPlayerInitialGainLocked());
            }
            r.play();
            ringtone = r;
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static void startToneGeneratorFallbackLocked() {
        try {
            int volPct = systemAlarmVolumeApplied
                    ? 100
                    : Math.max(25, Math.min(100, Math.round(targetVolume * 100f)));
            toneGenerator = new ToneGenerator(AudioManager.STREAM_ALARM, volPct);
            toneRunnable = new Runnable() {
                @Override
                public void run() {
                    synchronized (LOCK) {
                        if (!running || toneGenerator == null) return;
                        try {
                            toneGenerator.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 420);
                        } catch (Exception ignored) {
                        }
                        HANDLER.postDelayed(this, 850L);
                    }
                }
            };
            HANDLER.post(toneRunnable);
        } catch (Exception ignored) {
        }
    }

    private static void startSoundLocked(Context context, JSONObject alarm) {
        stopSoundLocked();
        boolean started = false;
        String soundId = alarm.optString("soundId", "classic");

        // 1) Custom audio saved in Device Protected Storage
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
                    float initialVol = getPlayerInitialGainLocked();
                    mp.setVolume(initialVol, initialVol);
                    mp.prepare();
                    mp.start();
                    mediaPlayer = mp;
                    started = true;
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

        // 2) MediaPlayer with system ALARM -> RINGTONE -> NOTIFICATION URIs
        int[] uriTypes = new int[]{
                RingtoneManager.TYPE_ALARM,
                RingtoneManager.TYPE_RINGTONE,
                RingtoneManager.TYPE_NOTIFICATION
        };
        if (!started) {
            for (int type : uriTypes) {
                Uri uri = null;
                try {
                    uri = RingtoneManager.getDefaultUri(type);
                } catch (Exception ignored) {
                }
                if (tryPlayUriWithMediaPlayerLocked(context, uri, AudioAttributes.CONTENT_TYPE_SONIFICATION)) {
                    started = true;
                    break;
                }
            }
        }

        // 3) Android Ringtone API fallback
        if (!started) {
            for (int type : uriTypes) {
                Uri uri = null;
                try {
                    uri = RingtoneManager.getDefaultUri(type);
                } catch (Exception ignored) {
                }
                if (tryPlayUriWithRingtoneLocked(context, uri)) {
                    started = true;
                    break;
                }
            }
        }

        // 4) Guaranteed ToneGenerator beep fallback (works in Direct Boot with zero ringtone URI)
        if (!started) {
            startToneGeneratorFallbackLocked();
        }

        boolean canRampRingtone = ringtone != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
        if (progressiveVolume && (mediaPlayer != null || canRampRingtone)) {
            ringStartMs = System.currentTimeMillis();
            final float fullGain = getPlayerFullGainLocked();
            final float startGain = Math.min(0.15f, fullGain);
            rampRunnable = new Runnable() {
                @Override
                public void run() {
                    synchronized (LOCK) {
                        if (!running) return;
                        boolean hasTarget = mediaPlayer != null
                                || (ringtone != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P);
                        if (!hasTarget) return;
                        float progress = Math.min(1f, (System.currentTimeMillis() - ringStartMs) / 25_000f);
                        float vol = startGain + (fullGain - startGain) * progress;
                        try {
                            if (mediaPlayer != null) {
                                mediaPlayer.setVolume(vol, vol);
                            } else if (ringtone != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                                ringtone.setVolume(vol);
                            }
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
        if (toneRunnable != null) {
            HANDLER.removeCallbacks(toneRunnable);
            toneRunnable = null;
        }
        if (toneGenerator != null) {
            try {
                toneGenerator.stopTone();
                toneGenerator.release();
            } catch (Exception ignored) {
            }
            toneGenerator = null;
        }
        if (ringtone != null) {
            try {
                if (ringtone.isPlaying()) ringtone.stop();
            } catch (Exception ignored) {
            }
            ringtone = null;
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
            AudioAttributes alarmAttrs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                alarmAttrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0), alarmAttrs);
            } else if (alarmAttrs != null) {
                vibrator.vibrate(pattern, 0, alarmAttrs);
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
        activeAlarmJson = null;
        if (capRunnable != null) {
            HANDLER.removeCallbacks(capRunnable);
            capRunnable = null;
        }
        stopSoundLocked();
        stopVibrationLocked();
        restoreSystemAlarmVolumeLocked();
        abandonAlarmAudioFocusLocked();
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
