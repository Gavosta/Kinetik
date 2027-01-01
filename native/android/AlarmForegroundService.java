package com.kinetik.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;

/**
 * Native foreground alarm playback service. Plays the Android alarm sound stream,
 * supports progressive volume fade-in, vibration, wake lock, and full-screen lock-screen launch.
 */
public class AlarmForegroundService extends Service {
    public static final String ACTION_START = "com.kinetik.app.ALARM_START";
    public static final String ACTION_STOP = "com.kinetik.app.ALARM_STOP";
    private static final String LEGACY_CHANNEL_ID = "kinetik_native_alarms";
    private static final String CHANNEL_ID = "kinetik_native_alarms_silent";
    private static final int NOTIFICATION_ID = 42001;
    private static final long MAX_RING_DURATION_MS = 180_000L; // 3 min safety cap

    private static volatile boolean running = false;
    private static volatile String activeAlarmId = null;

    private MediaPlayer mediaPlayer;
    private Vibrator vibrator;
    private PowerManager.WakeLock wakeLock;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable rampRunnable;
    private Runnable capRunnable;
    private float targetVolume = 0.9f;
    private boolean progressiveVolume = false;
    private long ringStartMs = 0L;

    public static boolean isRunning() {
        return running;
    }

    public static String getActiveAlarmId() {
        return activeAlarmId;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            stopEverything();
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
        if (alarm == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String alarmId = alarm.optString("id", "alarm");
        activeAlarmId = alarmId;
        running = true;
        targetVolume = (float) Math.max(0.05, Math.min(1.0, alarm.optDouble("volume", 0.9)));
        progressiveVolume = alarm.optBoolean("progressiveVolume", false);
        boolean vibrateEnabled = alarm.optBoolean("vibrate", true);
        String note = alarm.optString("note", "").trim();
        String timeStr = alarm.optString("time", "");
        String title = note.isEmpty() ? "Alarme Kinetik" : note;
        String subtitle = (isTest ? "Test · " : "") + timeStr;

        acquireWakeLock();
        Notification notification = buildAlarmNotification(title, subtitle, alarm, isTest);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        startSound(alarm);
        if (vibrateEnabled) startVibration();
        scheduleAutoStop();

        // Also attempt direct launch so lock screen opens immediately when permitted
        try {
            Intent fullScreen = buildRingingActivityIntent(this, alarm, isTest);
            startActivity(fullScreen);
        } catch (Exception ignored) {
            // Full-screen notification intent above remains available as fallback
        }

        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopEverything();
        super.onDestroy();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        // Remove the old high-importance channel so Android stops showing popup banners
        try {
            nm.deleteNotificationChannel(LEGACY_CHANNEL_ID);
        } catch (Exception ignored) {
        }
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Alarmes Kinetik (silencieux)",
                NotificationManager.IMPORTANCE_MIN
        );
        channel.setDescription("Service interne requis par Android pour jouer l’alarme sans bannière");
        channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
        channel.setShowBadge(false);
        channel.enableVibration(false);
        channel.enableLights(false);
        channel.setSound(null, null);
        nm.createNotificationChannel(channel);
    }

    private Intent buildRingingActivityIntent(Context ctx, JSONObject alarm, boolean isTest) {
        Intent i = new Intent(ctx, AlarmRingingActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        i.putExtra(AlarmScheduler.EXTRA_ALARM_ID, alarm.optString("id", "alarm"));
        i.putExtra(AlarmScheduler.EXTRA_ALARM_JSON, alarm.toString());
        i.putExtra(AlarmScheduler.EXTRA_IS_TEST, isTest);
        return i;
    }

    private Notification buildAlarmNotification(String title, String text, JSONObject alarm, boolean isTest) {
        Intent fullIntent = buildRingingActivityIntent(this, alarm, isTest);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent fullPi = PendingIntent.getActivity(this, 42002, fullIntent, piFlags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title)
                .setContentText(text)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setVisibility(NotificationCompat.VISIBILITY_SECRET)
                .setOngoing(true)
                .setAutoCancel(false)
                .setContentIntent(fullPi)
                .build();
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) return;
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "kinetik:alarm_wakelock"
                );
                wakeLock.acquire(MAX_RING_DURATION_MS + 10_000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void startSound(JSONObject alarm) {
        stopSound();
        boolean playedCustom = false;
        String soundId = alarm != null ? alarm.optString("soundId", "classic") : "classic";
        if ("custom".equals(soundId)) {
            String customKey = alarm.optString("customSoundKey", "").trim();
            String lookupKey = customKey.isEmpty() ? "custom_alarm" : customKey;
            File customFile = AlarmScheduler.findCustomAudioFile(this, lookupKey);
            if (customFile != null && customFile.exists() && customFile.length() > 0) {
                FileInputStream fis = null;
                try {
                    mediaPlayer = new MediaPlayer();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        mediaPlayer.setAudioAttributes(
                                new AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_ALARM)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                        .build()
                        );
                    }
                    fis = new FileInputStream(customFile);
                    mediaPlayer.setDataSource(fis.getFD());
                    mediaPlayer.setLooping(true);
                    float initialVol = progressiveVolume ? Math.min(0.15f, targetVolume) : targetVolume;
                    mediaPlayer.setVolume(initialVol, initialVol);
                    mediaPlayer.prepare();
                    mediaPlayer.start();
                    playedCustom = true;
                } catch (Exception ignored) {
                    stopSound();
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

                mediaPlayer = new MediaPlayer();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    mediaPlayer.setAudioAttributes(
                            new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_ALARM)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                    .build()
                    );
                }
                mediaPlayer.setDataSource(this, alarmUri);
                mediaPlayer.setLooping(true);
                float initialVol = progressiveVolume ? Math.min(0.15f, targetVolume) : targetVolume;
                mediaPlayer.setVolume(initialVol, initialVol);
                mediaPlayer.prepare();
                mediaPlayer.start();
            } catch (Exception ignored) {
                stopSound();
                return;
            }
        }

        if (progressiveVolume && mediaPlayer != null) {
            ringStartMs = System.currentTimeMillis();
            rampRunnable = new Runnable() {
                @Override
                public void run() {
                    if (mediaPlayer == null) return;
                    float progress = Math.min(1f, (System.currentTimeMillis() - ringStartMs) / 25_000f);
                    float vol = 0.12f + (targetVolume - 0.12f) * progress;
                    try {
                        mediaPlayer.setVolume(vol, vol);
                    } catch (Exception ignored) {
                    }
                    if (progress < 1f) {
                        handler.postDelayed(this, 1_000L);
                    }
                }
            };
            handler.postDelayed(rampRunnable, 1_000L);
        }
    }

    private void stopSound() {
        if (rampRunnable != null) {
            handler.removeCallbacks(rampRunnable);
            rampRunnable = null;
        }
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) mediaPlayer.stop();
                mediaPlayer.release();
            } catch (Exception ignored) {
            }
            mediaPlayer = null;
        }
    }

    @SuppressWarnings("deprecation")
    private void startVibration() {
        try {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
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

    private void stopVibration() {
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {
            }
            vibrator = null;
        }
    }

    private void scheduleAutoStop() {
        if (capRunnable != null) handler.removeCallbacks(capRunnable);
        capRunnable = () -> {
            stopEverything();
            stopSelf();
        };
        handler.postDelayed(capRunnable, MAX_RING_DURATION_MS);
    }

    private void stopEverything() {
        running = false;
        activeAlarmId = null;
        if (capRunnable != null) {
            handler.removeCallbacks(capRunnable);
            capRunnable = null;
        }
        stopSound();
        stopVibration();
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {
            }
        }
        wakeLock = null;
    }
}
