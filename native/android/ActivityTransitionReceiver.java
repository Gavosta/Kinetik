package com.kinetik.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import com.google.android.gms.location.ActivityTransition;
import com.google.android.gms.location.ActivityTransitionEvent;
import com.google.android.gms.location.ActivityTransitionResult;
import com.google.android.gms.location.DetectedActivity;

/**
 * Receives low-power activity transitions (IN_VEHICLE, ON_BICYCLE, WALKING, RUNNING, STILL)
 * from Google Play Services so Kinetik automatically blocks step counting during car/bus/bike trips.
 */
public class ActivityTransitionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!ActivityTransitionResult.hasResult(intent)) return;

        ActivityTransitionResult result = ActivityTransitionResult.extractResult(intent);
        if (result == null) return;

        for (ActivityTransitionEvent event : result.getTransitionEvents()) {
            int type = event.getActivityType();
            int transition = event.getTransitionType();

            if (type == DetectedActivity.IN_VEHICLE) {
                if (transition == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
                    PedometerForegroundService.setTransitState(context, true, "vehicle");
                } else if (transition == ActivityTransition.ACTIVITY_TRANSITION_EXIT) {
                    PedometerForegroundService.setTransitState(context, false, "none");
                }
            } else if (type == DetectedActivity.ON_BICYCLE) {
                if (transition == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
                    PedometerForegroundService.setTransitState(context, true, "bicycle");
                } else if (transition == ActivityTransition.ACTIVITY_TRANSITION_EXIT) {
                    PedometerForegroundService.setTransitState(context, false, "none");
                }
            } else if ((type == DetectedActivity.WALKING
                    || type == DetectedActivity.RUNNING
                    || type == DetectedActivity.STILL)
                    && transition == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
                PedometerForegroundService.setTransitState(context, false, "none");
            }
        }
    }
}
