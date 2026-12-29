package com.kinetik.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import com.google.android.gms.location.ActivityTransition;
import com.google.android.gms.location.ActivityTransitionEvent;
import com.google.android.gms.location.ActivityTransitionResult;
import com.google.android.gms.location.DetectedActivity;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * Receives low-power activity transitions (IN_VEHICLE, ON_BICYCLE, WALKING, RUNNING, STILL)
 * from Google Play Services so Kinetik blocks step counting only during real trips and clears
 * the lock immediately when the user stops moving, walks, runs, or exits the vehicle.
 */
public class ActivityTransitionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!ActivityTransitionResult.hasResult(intent)) return;

        ActivityTransitionResult result = ActivityTransitionResult.extractResult(intent);
        if (result == null) return;

        List<ActivityTransitionEvent> events = new ArrayList<>(result.getTransitionEvents());
        Collections.sort(events, new Comparator<ActivityTransitionEvent>() {
            @Override
            public int compare(ActivityTransitionEvent a, ActivityTransitionEvent b) {
                return Long.compare(a.getElapsedRealTimeNanos(), b.getElapsedRealTimeNanos());
            }
        });

        for (ActivityTransitionEvent event : events) {
            int type = event.getActivityType();
            int transition = event.getTransitionType();
            long elapsedNs = event.getElapsedRealTimeNanos();

            if (type == DetectedActivity.IN_VEHICLE) {
                if (transition == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
                    PedometerForegroundService.handleTransitEnter(context, "vehicle", elapsedNs);
                } else if (transition == ActivityTransition.ACTIVITY_TRANSITION_EXIT) {
                    PedometerForegroundService.clearTransitState(context, elapsedNs, false);
                }
            } else if (type == DetectedActivity.ON_BICYCLE) {
                if (transition == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
                    PedometerForegroundService.handleTransitEnter(context, "bicycle", elapsedNs);
                } else if (transition == ActivityTransition.ACTIVITY_TRANSITION_EXIT) {
                    PedometerForegroundService.clearTransitState(context, elapsedNs, false);
                }
            } else if ((type == DetectedActivity.WALKING
                    || type == DetectedActivity.RUNNING
                    || type == DetectedActivity.STILL)
                    && transition == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
                PedometerForegroundService.clearTransitState(context, elapsedNs, false);
            }
        }
    }
}
