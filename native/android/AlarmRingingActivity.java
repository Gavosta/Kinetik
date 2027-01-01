package com.kinetik.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.Locale;
import java.util.Random;

/**
 * Native full-screen lock-screen alarm UI built programmatically (zero XML layout dependency).
 * Turns the screen on directly over the lock screen without posting any notification and
 * allows immediate Snooze or Dismiss without unlocking the phone first.
 */
public class AlarmRingingActivity extends Activity {
    private static final Handler STATIC_HANDLER = new Handler(Looper.getMainLooper());
    private static volatile boolean visible = false;
    private static WeakReference<AlarmRingingActivity> currentInstance = new WeakReference<>(null);

    private JSONObject alarm;
    private boolean isTest = false;
    private boolean isSnooze = false;
    private boolean handledAction = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable holdTick;
    private long holdStartMs = 0L;
    private int mathResult = 0;

    private final AlarmPlayer.AutoStopListener autoStopListener = () -> {
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        closeActivityCleanly();
    };

    public static boolean isVisible() {
        return visible;
    }

    public static void finishIfOpen() {
        STATIC_HANDLER.post(() -> {
            AlarmRingingActivity inst = currentInstance.get();
            if (inst != null && !inst.isFinishing()) {
                inst.handledAction = true;
                inst.closeActivityCleanly();
            }
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentInstance = new WeakReference<>(this);
        setVolumeControlStream(AudioManager.STREAM_ALARM);
        configureLockScreenWindow();
        AlarmPlayer.setAutoStopListener(autoStopListener);
        if (!handleIncomingAlarmIntent(getIntent())) {
            AlarmPlayer.stop();
            AlarmOverlay.dismiss();
            closeActivityCleanly();
            return;
        }
        visible = true;
        AlarmOverlay.dismiss();
        buildUi();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        currentInstance = new WeakReference<>(this);
        configureLockScreenWindow();
        handledAction = false;
        if (!handleIncomingAlarmIntent(intent)) {
            AlarmPlayer.stop();
            AlarmOverlay.dismiss();
            closeActivityCleanly();
            return;
        }
        visible = true;
        AlarmOverlay.dismiss();
        buildUi();
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        currentInstance = new WeakReference<>(this);
        AlarmOverlay.dismiss();
        configureLockScreenWindow();
        if (alarm != null && !handledAction) {
            AlarmPlayer.wakeScreen(this);
        }
    }

    @Override
    protected void onPause() {
        visible = false;
        super.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        // Keep the ringing screen visible until the user explicitly taps Snooze or Dismiss
    }

    @Override
    protected void onDestroy() {
        visible = false;
        AlarmRingingActivity inst = currentInstance.get();
        if (inst == this) {
            currentInstance.clear();
        }
        cancelHoldTimer();
        AlarmPlayer.clearAutoStopListener(autoStopListener);
        if (isFinishing() && !handledAction && alarm != null) {
            String myId = alarm.optString("id", "alarm");
            if (myId.equals(AlarmPlayer.getActiveAlarmId())) {
                AlarmPlayer.stop();
                AlarmOverlay.dismiss();
            }
        }
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    private void configureLockScreenWindow() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        // Keep both legacy flags and keep-screen-on so every OEM turns the display on over lock screen
        getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                        | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_ALLOW_LOCK_WHILE_SCREEN_ON
        );
        AlarmPlayer.wakeScreen(this);
    }

    private boolean handleIncomingAlarmIntent(Intent intent) {
        if (intent == null) return false;
        isTest = intent.getBooleanExtra(AlarmScheduler.EXTRA_IS_TEST, false);
        isSnooze = intent.getBooleanExtra(AlarmScheduler.EXTRA_IS_SNOOZE, false);
        String alarmId = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_ID);
        String raw = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_JSON);

        JSONObject resolved = null;
        if (!isTest && alarmId != null && !alarmId.isEmpty()) {
            resolved = AlarmScheduler.findAlarmById(this, alarmId);
        }
        if (resolved == null && raw != null) {
            try {
                resolved = new JSONObject(raw);
            } catch (Exception ignored) {
            }
        }
        if (resolved == null) return false;

        // If a non-snooze alarm was explicitly disabled in storage before firing (and no snapshot requested it),
        // still allow showing it only if it is currently playing so the user can always dismiss.
        if (!isTest && !isSnooze && !resolved.optBoolean("enabled", false) && !AlarmPlayer.isRunning()) {
            return false;
        }

        alarm = resolved;
        AlarmPlayer.cancelLegacyNotification(this);

        boolean scheduleHandled = intent.getBooleanExtra(AlarmScheduler.EXTRA_SCHEDULE_HANDLED, false);
        if (!isTest && !scheduleHandled) {
            String resolvedId = alarm.optString("id", "");
            if (isSnooze) {
                AlarmScheduler.clearSnooze(this, resolvedId);
            } else {
                // Fallback when launched directly without going through launchAlarmRinging
                AlarmScheduler.rescheduleAll(this);
            }
        }

        AlarmPlayer.start(this, alarm);
        return true;
    }

    private void closeActivityCleanly() {
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            finishAndRemoveTask();
        } else {
            finish();
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }

    private GradientDrawable roundedBg(int color, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        return d;
    }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.parseColor("#0B1120"));
        root.setPadding(dp(24), dp(36), dp(24), dp(36));

        if (isTest) {
            TextView tag = new TextView(this);
            tag.setText("Aperçu de l’alarme native");
            tag.setTextColor(Color.parseColor("#5EEAD4"));
            tag.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            tag.setGravity(Gravity.CENTER);
            root.addView(tag);
        }

        String timeStr = alarm.optString("time", "07:00");
        TextView timeView = new TextView(this);
        timeView.setText(timeStr);
        timeView.setTextColor(Color.WHITE);
        timeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 58);
        timeView.setTypeface(Typeface.DEFAULT_BOLD);
        timeView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams timeParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        timeParams.topMargin = dp(8);
        root.addView(timeView, timeParams);

        String note = alarm.optString("note", "").trim();
        TextView noteView = new TextView(this);
        noteView.setText(note.isEmpty() ? "Alarme Kinetik" : note);
        noteView.setTextColor(Color.parseColor("#CBD5E1"));
        noteView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        noteView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams noteParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        noteParams.topMargin = dp(8);
        noteParams.bottomMargin = dp(32);
        root.addView(noteView, noteParams);

        // Snooze buttons
        TextView snoozeLabel = new TextView(this);
        snoozeLabel.setText("Répéter plus tard");
        snoozeLabel.setTextColor(Color.parseColor("#94A3B8"));
        snoozeLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        snoozeLabel.setGravity(Gravity.CENTER);
        root.addView(snoozeLabel);

        LinearLayout snoozeRow = new LinearLayout(this);
        snoozeRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rowParams.topMargin = dp(10);
        rowParams.bottomMargin = dp(28);
        int defaultSnooze = Math.max(5, alarm.optInt("snoozeMin", 10));
        int[] snoozeChoices = new int[]{5, defaultSnooze == 5 ? 10 : defaultSnooze, 15};

        for (int i = 0; i < snoozeChoices.length; i++) {
            final int mins = snoozeChoices[i];
            Button btn = new Button(this);
            btn.setText(String.format(Locale.FRANCE, "+%d min", mins));
            btn.setAllCaps(false);
            btn.setTextColor(Color.WHITE);
            btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            btn.setBackground(roundedBg(Color.parseColor("#1E293B"), 12));
            btn.setOnClickListener(v -> handleSnooze(mins));
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(0, dp(48), 1f);
            if (i > 0) bp.leftMargin = dp(8);
            snoozeRow.addView(btn, bp);
        }
        root.addView(snoozeRow, rowParams);

        String challenge = alarm.optString("challenge", "none");
        if ("math".equals(challenge)) {
            buildMathDismiss(root);
        } else if ("hold".equals(challenge)) {
            buildHoldDismiss(root);
        } else {
            Button dismissBtn = new Button(this);
            dismissBtn.setText("Arrêter l’alarme");
            dismissBtn.setAllCaps(false);
            dismissBtn.setTextColor(Color.WHITE);
            dismissBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
            dismissBtn.setTypeface(Typeface.DEFAULT_BOLD);
            dismissBtn.setBackground(roundedBg(Color.parseColor("#0D9488"), 14));
            dismissBtn.setOnClickListener(v -> handleDismiss());
            root.addView(dismissBtn, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    dp(56)
            ));
        }

        setContentView(root);
    }

    private void buildMathDismiss(LinearLayout root) {
        Random rnd = new Random();
        int a = 11 + rnd.nextInt(19);
        int b = 6 + rnd.nextInt(14);
        mathResult = a + b;

        TextView prompt = new TextView(this);
        prompt.setText(String.format(Locale.FRANCE, "Résolvez pour arrêter : %d + %d = ?", a, b));
        prompt.setTextColor(Color.parseColor("#E2E8F0"));
        prompt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        prompt.setGravity(Gravity.CENTER);
        root.addView(prompt);

        TextView errView = new TextView(this);
        errView.setTextColor(Color.parseColor("#FDA4AF"));
        errView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        errView.setGravity(Gravity.CENTER);

        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams fp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        fp.topMargin = dp(12);

        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_NUMBER);
        input.setHint("Réponse");
        input.setHintTextColor(Color.parseColor("#94A3B8"));
        input.setTextColor(Color.WHITE);
        input.setGravity(Gravity.CENTER);
        input.setBackground(roundedBg(Color.parseColor("#1E293B"), 12));
        LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(0, dp(52), 1f);
        form.addView(input, ip);

        Button submit = new Button(this);
        submit.setText("Arrêter");
        submit.setAllCaps(false);
        submit.setTextColor(Color.WHITE);
        submit.setTypeface(Typeface.DEFAULT_BOLD);
        submit.setBackground(roundedBg(Color.parseColor("#0D9488"), 12));
        submit.setOnClickListener(v -> {
            try {
                int val = Integer.parseInt(input.getText().toString().trim());
                if (val == mathResult) {
                    handleDismiss();
                    return;
                }
            } catch (Exception ignored) {
            }
            errView.setText("Réponse incorrecte, réessayez.");
            input.setText("");
        });
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(dp(110), dp(52));
        sp.leftMargin = dp(8);
        form.addView(submit, sp);

        root.addView(form, fp);
        LinearLayout.LayoutParams ep = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        ep.topMargin = dp(8);
        root.addView(errView, ep);
    }

    private void buildHoldDismiss(LinearLayout root) {
        Button holdBtn = new Button(this);
        holdBtn.setText("Maintenir 2 s pour arrêter");
        holdBtn.setAllCaps(false);
        holdBtn.setTextColor(Color.WHITE);
        holdBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        holdBtn.setTypeface(Typeface.DEFAULT_BOLD);
        holdBtn.setBackground(roundedBg(Color.parseColor("#0D9488"), 14));
        holdBtn.setOnTouchListener((v, event) -> {
            if (event.getAction() == MotionEvent.ACTION_DOWN) {
                startHoldTimer(holdBtn);
                return true;
            }
            if (event.getAction() == MotionEvent.ACTION_UP || event.getAction() == MotionEvent.ACTION_CANCEL) {
                cancelHoldTimer();
                holdBtn.setText("Maintenir 2 s pour arrêter");
                return true;
            }
            return false;
        });
        root.addView(holdBtn, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(56)
        ));
    }

    private void startHoldTimer(Button btn) {
        cancelHoldTimer();
        holdStartMs = System.currentTimeMillis();
        holdTick = new Runnable() {
            @Override
            public void run() {
                long elapsed = System.currentTimeMillis() - holdStartMs;
                int pct = (int) Math.min(100, (elapsed * 100L) / 2000L);
                btn.setText(String.format(Locale.FRANCE, "Maintenir… %d %%", pct));
                if (pct >= 100) {
                    cancelHoldTimer();
                    handleDismiss();
                    return;
                }
                handler.postDelayed(this, 60L);
            }
        };
        handler.postDelayed(holdTick, 60L);
    }

    private void cancelHoldTimer() {
        if (holdTick != null) {
            handler.removeCallbacks(holdTick);
            holdTick = null;
        }
    }

    private void handleSnooze(int minutes) {
        handledAction = true;
        cancelHoldTimer();
        AlarmScheduler.stopAlarmService(this);
        if (!isTest && alarm != null) {
            AlarmScheduler.scheduleSnooze(this, alarm, minutes);
        }
        closeActivityCleanly();
    }

    private void handleDismiss() {
        handledAction = true;
        cancelHoldTimer();
        AlarmScheduler.stopAlarmService(this);
        if (!isTest && alarm != null) {
            AlarmScheduler.handleAlarmDismissed(this, alarm.optString("id"));
        }
        closeActivityCleanly();
    }
}
