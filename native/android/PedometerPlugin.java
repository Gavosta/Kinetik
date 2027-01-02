package com.kinetik.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;

/**
 * Capacitor 7 bridge exposing the always-on native Android hardware step counter
 * foreground service to the Kinetik web application. No pause/resume is exposed.
 */
@CapacitorPlugin(
        name = "KinetikPedometer",
        permissions = {
                @Permission(
                        alias = "activity",
                        strings = {Manifest.permission.ACTIVITY_RECOGNITION}
                ),
                @Permission(
                        alias = "notifications",
                        strings = {Manifest.permission.POST_NOTIFICATIONS}
                )
        }
)
public class PedometerPlugin extends Plugin implements PedometerForegroundService.StepListener {
    private boolean pendingStartAfterPermission = false;

    @Override
    public void load() {
        super.load();
        PedometerForegroundService.setStepListener(this);
        // Automatically ensure the always-on service is running whenever permissions are already granted
        Context ctx = getContext();
        if (ctx != null
                && PedometerForegroundService.isHardwareSensorAvailable(ctx)
                && hasActivityPermission(ctx)
                && !PedometerForegroundService.isServiceRunning()) {
            launchForegroundService(ctx, PedometerForegroundService.ACTION_START);
        }
    }

    @Override
    protected void handleOnDestroy() {
        PedometerForegroundService.setStepListener(null);
        super.handleOnDestroy();
    }

    @Override
    public void onStateChanged() {
        if (getBridge() == null) return;
        JSObject payload = buildJsState(getContext());
        notifyListeners("stepsUpdated", payload);
    }

    private boolean hasActivityPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return true;
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACTIVITY_RECOGNITION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasNotificationPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject buildJsState(Context ctx) {
        try {
            org.json.JSONObject raw = PedometerForegroundService.buildStateSnapshot(ctx);
            JSObject out = JSObject.fromJSONObject(raw);
            out.put("activityPermissionGranted", hasActivityPermission(ctx));
            out.put("notificationPermissionGranted", hasNotificationPermission(ctx));
            return out;
        } catch (Exception e) {
            JSObject fallback = new JSObject();
            fallback.put("available", PedometerForegroundService.isHardwareSensorAvailable(ctx));
            fallback.put("sensorType", PedometerForegroundService.detectSensorType(ctx));
            fallback.put("running", PedometerForegroundService.isServiceRunning());
            fallback.put("enabled", true);
            fallback.put("activityPermissionGranted", hasActivityPermission(ctx));
            fallback.put("notificationPermissionGranted", hasNotificationPermission(ctx));
            return fallback;
        }
    }

    @PluginMethod
    public void getState(PluginCall call) {
        Context ctx = getContext();
        // Keep service alive automatically when permission is granted
        if (PedometerForegroundService.isHardwareSensorAvailable(ctx)
                && hasActivityPermission(ctx)
                && !PedometerForegroundService.isServiceRunning()) {
            launchForegroundService(ctx, PedometerForegroundService.ACTION_START);
        }
        call.resolve(buildJsState(ctx));
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        Context ctx = getContext();
        if (hasActivityPermission(ctx) && hasNotificationPermission(ctx)) {
            if (PedometerForegroundService.isHardwareSensorAvailable(ctx)
                    && !PedometerForegroundService.isServiceRunning()) {
                launchForegroundService(ctx, PedometerForegroundService.ACTION_START);
            }
            call.resolve(buildJsState(ctx));
            return;
        }
        pendingStartAfterPermission = true;
        if (!hasActivityPermission(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            requestPermissionForAlias("activity", call, "onActivityPermResult");
        } else if (!hasNotificationPermission(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissionForAlias("notifications", call, "onNotificationPermResult");
        } else {
            call.resolve(buildJsState(ctx));
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        if (!PedometerForegroundService.isHardwareSensorAvailable(ctx)) {
            JSObject res = buildJsState(ctx);
            res.put("error", "Ce téléphone ne dispose pas de capteur matériel de pas.");
            call.resolve(res);
            return;
        }

        int dailyGoal = call.getInt("dailyGoal", 10000);
        float heightCm = call.getFloat("heightCm", 175f);
        float weightKg = call.getFloat("weightKg", 75f);
        float strideM = call.getFloat("strideM", 0f);
        PedometerForegroundService.saveConfig(ctx, dailyGoal, heightCm, weightKg, strideM);

        if (!hasActivityPermission(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            pendingStartAfterPermission = true;
            requestPermissionForAlias("activity", call, "onActivityPermResult");
            return;
        }

        if (!hasNotificationPermission(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pendingStartAfterPermission = true;
            requestPermissionForAlias("notifications", call, "onNotificationPermResult");
            return;
        }

        launchForegroundService(ctx, PedometerForegroundService.ACTION_START);
        call.resolve(buildJsState(ctx));
    }

    @PermissionCallback
    private void onActivityPermResult(PluginCall call) {
        Context ctx = getContext();
        if (getPermissionState("activity") != PermissionState.GRANTED && !hasActivityPermission(ctx)) {
            pendingStartAfterPermission = false;
            JSObject res = buildJsState(ctx);
            res.put("error", "Autorisation « Activité physique » refusée. Activez-la dans les paramètres Android.");
            call.resolve(res);
            return;
        }
        if (!hasNotificationPermission(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissionForAlias("notifications", call, "onNotificationPermResult");
            return;
        }
        if (pendingStartAfterPermission) {
            pendingStartAfterPermission = false;
            launchForegroundService(ctx, PedometerForegroundService.ACTION_START);
        }
        call.resolve(buildJsState(ctx));
    }

    @PermissionCallback
    private void onNotificationPermResult(PluginCall call) {
        Context ctx = getContext();
        if (pendingStartAfterPermission) {
            pendingStartAfterPermission = false;
            launchForegroundService(ctx, PedometerForegroundService.ACTION_START);
        }
        call.resolve(buildJsState(ctx));
    }

    @PluginMethod
    public void resetToday(PluginCall call) {
        Context ctx = getContext();
        PedometerForegroundService.resetTodayInPrefs(ctx);
        if (PedometerForegroundService.isServiceRunning()) {
            launchForegroundService(ctx, PedometerForegroundService.ACTION_REFRESH);
        }
        call.resolve(buildJsState(ctx));
    }

    @PluginMethod
    public void restoreToday(PluginCall call) {
        Context ctx = getContext();
        String dateYmd = call.getString("dateYmd", "");
        int steps = call.getInt("steps", 0);
        int elapsedSec = call.getInt("elapsedSec", 0);
        int dailyGoal = call.getInt("dailyGoal", 0);
        float strideM = call.getFloat("strideM", -1f);
        boolean changed = PedometerForegroundService.restoreTodaySteps(
                ctx,
                dateYmd,
                steps,
                elapsedSec,
                dailyGoal,
                strideM
        );
        if (changed && PedometerForegroundService.isServiceRunning()) {
            launchForegroundService(ctx, PedometerForegroundService.ACTION_REFRESH);
        }
        call.resolve(buildJsState(ctx));
    }

    @PluginMethod
    public void updateConfig(PluginCall call) {
        Context ctx = getContext();
        int dailyGoal = call.getInt("dailyGoal", 10000);
        float heightCm = call.getFloat("heightCm", 175f);
        float weightKg = call.getFloat("weightKg", 75f);
        float strideM = call.getFloat("strideM", 0f);
        PedometerForegroundService.saveConfig(ctx, dailyGoal, heightCm, weightKg, strideM);
        if (PedometerForegroundService.isServiceRunning()) {
            launchForegroundService(ctx, PedometerForegroundService.ACTION_REFRESH);
        }
        call.resolve(buildJsState(ctx));
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                && !PedometerForegroundService.isIgnoringBatteryOptimizations(ctx)) {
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
        call.resolve(buildJsState(ctx));
    }

    @PluginMethod
    public void clearTransit(PluginCall call) {
        Context ctx = getContext();
        PedometerForegroundService.clearTransitState(ctx, 0L, true);
        if (PedometerForegroundService.isServiceRunning()) {
            launchForegroundService(ctx, PedometerForegroundService.ACTION_CLEAR_TRANSIT);
        }
        call.resolve(buildJsState(ctx));
    }

    @PluginMethod
    public void ackRollovers(PluginCall call) {
        Context ctx = getContext();
        JSArray dates = call.getArray("dates");
        if (dates != null) {
            PedometerForegroundService.acknowledgeRollovers(ctx, (JSONArray) dates);
        }
        call.resolve(buildJsState(ctx));
    }

    private void launchForegroundService(Context ctx, String action) {
        try {
            Intent intent = new Intent(ctx, PedometerForegroundService.class);
            intent.setAction(action);
            ContextCompat.startForegroundService(ctx, intent);
        } catch (Exception ignored) {
        }
    }
}
