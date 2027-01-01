package com.kinetik.app;

import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.Locale;

/**
 * Full-screen floating overlay fallback (SYSTEM_ALERT_WINDOW) shown only when
 * Android Background Activity Launch rules prevent AlarmRingingActivity from opening.
 * Provides immediate Snooze and Dismiss controls with zero notification.
 */
public final class AlarmOverlay {
    private static final Handler HANDLER = new Handler(Looper.getMainLooper());
    private static final Object LOCK = new Object();
    private static View currentView;
    private static WindowManager currentWm;

    private AlarmOverlay() {
    }

    public static boolean isShowing() {
        synchronized (LOCK) {
            return currentView != null;
        }
    }

    public static boolean canShow(Context context) {
        if (context == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            return Settings.canDrawOverlays(context);
        } catch (Exception e) {
            return false;
        }
    }

    public static void show(Context context, JSONObject alarm, boolean isTest, boolean isSnooze) {
        if (context == null || alarm == null) return;
        final Context appCtx = context.getApplicationContext();
        if (!canShow(appCtx)) return;

        HANDLER.post(() -> {
            if (!AlarmPlayer.isRunning()) return;
            if (AlarmRingingActivity.isVisible()) return;
            dismissNow();

            try {
                WindowManager wm = (WindowManager) appCtx.getSystemService(Context.WINDOW_SERVICE);
                if (wm == null) return;

                int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                        : WindowManager.LayoutParams.TYPE_SYSTEM_ALERT;

                @SuppressWarnings("deprecation")
                int flags = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                        | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_ALLOW_LOCK_WHILE_SCREEN_ON;

                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                        WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.MATCH_PARENT,
                        type,
                        flags,
                        PixelFormat.TRANSLUCENT
                );
                params.gravity = Gravity.CENTER;

                View root = buildView(appCtx, alarm, isTest);
                wm.addView(root, params);
                synchronized (LOCK) {
                    currentView = root;
                    currentWm = wm;
                }
            } catch (Exception ignored) {
            }
        });
    }

    public static void dismiss() {
        HANDLER.post(AlarmOverlay::dismissNow);
    }

    private static void dismissNow() {
        View view;
        WindowManager wm;
        synchronized (LOCK) {
            view = currentView;
            wm = currentWm;
            currentView = null;
            currentWm = null;
        }
        if (view != null && wm != null) {
            try {
                wm.removeView(view);
            } catch (Exception ignored) {
            }
        }
    }

    private static int dp(Context ctx, int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                ctx.getResources().getDisplayMetrics()
        ));
    }

    private static GradientDrawable roundedBg(Context ctx, int color, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(ctx, radiusDp));
        return d;
    }

    private static View buildView(Context ctx, JSONObject alarm, boolean isTest) {
        LinearLayout root = new LinearLayout(ctx);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.parseColor("#F50B1120"));
        root.setPadding(dp(ctx, 24), dp(ctx, 36), dp(ctx, 24), dp(ctx, 36));
        root.setClickable(true);
        root.setFocusable(true);

        if (isTest) {
            TextView tag = new TextView(ctx);
            tag.setText("Aperçu de l’alarme native");
            tag.setTextColor(Color.parseColor("#5EEAD4"));
            tag.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            tag.setGravity(Gravity.CENTER);
            root.addView(tag);
        }

        String timeStr = alarm.optString("time", "07:00");
        TextView timeView = new TextView(ctx);
        timeView.setText(timeStr);
        timeView.setTextColor(Color.WHITE);
        timeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 58);
        timeView.setTypeface(Typeface.DEFAULT_BOLD);
        timeView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams timeParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        timeParams.topMargin = dp(ctx, 8);
        root.addView(timeView, timeParams);

        String note = alarm.optString("note", "").trim();
        TextView noteView = new TextView(ctx);
        noteView.setText(note.isEmpty() ? "Alarme Kinetik" : note);
        noteView.setTextColor(Color.parseColor("#CBD5E1"));
        noteView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        noteView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams noteParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        noteParams.topMargin = dp(ctx, 8);
        noteParams.bottomMargin = dp(ctx, 32);
        root.addView(noteView, noteParams);

        TextView snoozeLabel = new TextView(ctx);
        snoozeLabel.setText("Répéter plus tard");
        snoozeLabel.setTextColor(Color.parseColor("#94A3B8"));
        snoozeLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        snoozeLabel.setGravity(Gravity.CENTER);
        root.addView(snoozeLabel);

        LinearLayout snoozeRow = new LinearLayout(ctx);
        snoozeRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rowParams.topMargin = dp(ctx, 10);
        rowParams.bottomMargin = dp(ctx, 28);

        int defaultSnooze = Math.max(5, alarm.optInt("snoozeMin", 10));
        int[] snoozeChoices = new int[]{5, defaultSnooze == 5 ? 10 : defaultSnooze, 15};

        for (int i = 0; i < snoozeChoices.length; i++) {
            final int mins = snoozeChoices[i];
            Button btn = new Button(ctx);
            btn.setText(String.format(Locale.FRANCE, "+%d min", mins));
            btn.setAllCaps(false);
            btn.setTextColor(Color.WHITE);
            btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            btn.setBackground(roundedBg(ctx, Color.parseColor("#1E293B"), 12));
            btn.setOnClickListener(v -> {
                dismissNow();
                AlarmScheduler.stopAlarmService(ctx);
                if (!isTest) {
                    AlarmScheduler.scheduleSnooze(ctx, alarm, mins);
                }
            });
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(0, dp(ctx, 48), 1f);
            if (i > 0) bp.leftMargin = dp(ctx, 8);
            snoozeRow.addView(btn, bp);
        }
        root.addView(snoozeRow, rowParams);

        Button dismissBtn = new Button(ctx);
        dismissBtn.setText("Arrêter l’alarme");
        dismissBtn.setAllCaps(false);
        dismissBtn.setTextColor(Color.WHITE);
        dismissBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        dismissBtn.setTypeface(Typeface.DEFAULT_BOLD);
        dismissBtn.setBackground(roundedBg(ctx, Color.parseColor("#0D9488"), 14));
        dismissBtn.setOnClickListener(v -> {
            dismissNow();
            AlarmScheduler.stopAlarmService(ctx);
            if (!isTest) {
                AlarmScheduler.handleAlarmDismissed(ctx, alarm.optString("id"));
            }
        });
        root.addView(dismissBtn, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(ctx, 56)
        ));

        return root;
    }
}
