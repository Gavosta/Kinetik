package com.kinetik.app;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

/**
 * Automatically resumes the Kinetik native hardware pedometer service after device reboot
 * or app update if the user had it enabled.
 */
public class PedometerBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }
        if (!PedometerForegroundService.isEnabledInPrefs(context)) return;
        if (!PedometerForegroundService.isHardwareSensorAvailable(context)) return;

        // Android 10+ requires ACTIVITY_RECOGNITION before launching a health foreground service
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                && ContextCompat.checkSelfPermission(context, Manifest.permission.ACTIVITY_RECOGNITION)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        try {
            Intent serviceIntent = new Intent(context, PedometerForegroundService.class);
            serviceIntent.setAction(PedometerForegroundService.ACTION_START);
            ContextCompat.startForegroundService(context, serviceIntent);
        } catch (Exception ignored) {
            // Android 12+ may restrict background start under certain OEM battery policies
        }
    }
}
