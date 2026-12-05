package com.primaplatinumtech.guard;

import android.Manifest;
import android.content.Intent;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Starts and stops the on-duty heartbeat service (DutyBeatService) from the guard screen. The screen passes the
 * server's heartbeat address, the guard's sign-in token and the rule interval; the service does the sending.
 */
@CapacitorPlugin(
        name = "DutyBeat",
        permissions = {
                @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
                @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
        }
)
public class DutyBeatPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        String url = call.getString("url");
        String token = call.getString("token");
        if (url == null || !url.startsWith("https://") || token == null || token.isEmpty()) {
            call.reject("url (https) and token are needed");
            return;
        }
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "afterLocation");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void afterLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Location is not allowed for Prima. Allow it in the phone settings.", "NOT_AUTHORIZED");
            return;
        }
        begin(call);
    }

    private void begin(PluginCall call) {
        if (android.os.Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            // The service runs without it, but the guard would not see the on-duty notice; ask once, do not wait.
            requestPermissionForAlias("notifications", call, "afterNotifications");
            return;
        }
        launch(call);
    }

    @PermissionCallback
    private void afterNotifications(PluginCall call) {
        launch(call);
    }

    private void launch(PluginCall call) {
        Intent i = new Intent(getContext(), DutyBeatService.class);
        i.putExtra(DutyBeatService.EXTRA_URL, call.getString("url"));
        i.putExtra(DutyBeatService.EXTRA_TOKEN, call.getString("token"));
        i.putExtra(DutyBeatService.EXTRA_INTERVAL, call.getInt("intervalSec", 60));
        i.putExtra(DutyBeatService.EXTRA_TITLE, call.getString("title", "Prima: on duty"));
        i.putExtra(DutyBeatService.EXTRA_TEXT, call.getString("text", "Sending your duty heartbeat to CMS."));
        try {
            ContextCompat.startForegroundService(getContext(), i);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), DutyBeatService.class));
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("running", DutyBeatService.running);
        r.put("last", DutyBeatService.lastResult);
        call.resolve(r);
    }
}
