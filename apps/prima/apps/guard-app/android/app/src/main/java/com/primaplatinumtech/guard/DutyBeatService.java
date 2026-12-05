package com.primaplatinumtech.guard;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * The on-duty heartbeat that keeps going with the screen locked (guard phone test, 2 Dec 2026: the phone kept reading
 * its location while locked, but the app screen that sent it was paused, so CMS saw the guard go offline). This
 * foreground service, with its "Prima: on duty" notification, reads the location and sends the heartbeat to the
 * server itself, every rule interval, with the guard's own sign-in token. It stops when the server answers that the
 * shift has ended or the sign-in has ended, or when the app stops it (sign-out). It keeps nothing on the phone except
 * the token and the server address it was started with.
 */
public class DutyBeatService extends Service {
    static final String EXTRA_URL = "url";
    static final String EXTRA_TOKEN = "token";
    static final String EXTRA_INTERVAL = "intervalSec";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_TEXT = "text";
    private static final String CHANNEL = "prima-duty";
    private static final int NOTIFICATION_ID = 28352;

    /** Read by the plugin so the screen knows whether the service is sending. */
    static volatile boolean running = false;
    static volatile String lastResult = "";

    private HandlerThread thread;
    private Handler handler;
    private FusedLocationProviderClient client;
    private LocationCallback callback;
    private PowerManager.WakeLock wakeLock;
    private volatile Location lastFix;
    private volatile long lastBeatMs = 0;
    private String url;
    private String token;
    private long intervalMs = 60_000;

    private final Runnable beat = new Runnable() {
        @Override
        public void run() {
            send();
            if (running && handler != null) handler.postDelayed(this, intervalMs);
        }
    };

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getStringExtra(EXTRA_URL) == null || intent.getStringExtra(EXTRA_TOKEN) == null) {
            // Restarted by the system without its settings: nothing to send with, so stop.
            stopSelf();
            return START_NOT_STICKY;
        }
        url = intent.getStringExtra(EXTRA_URL);
        token = intent.getStringExtra(EXTRA_TOKEN);
        intervalMs = Math.max(30, intent.getIntExtra(EXTRA_INTERVAL, 60)) * 1000L;
        String title = intent.getStringExtra(EXTRA_TITLE);
        String text = intent.getStringExtra(EXTRA_TEXT);
        promote(title != null ? title : "Prima: on duty", text != null ? text : "Sending your duty heartbeat to CMS.");

        if (thread == null) {
            thread = new HandlerThread("prima-duty-beat");
            thread.start();
            handler = new Handler(thread.getLooper());
        }
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "prima:duty-beat");
            wakeLock.setReferenceCounted(false);
            // Released in onDestroy; capped at a shift's length so a lost stop never holds the phone awake for good.
            wakeLock.acquire(14L * 60 * 60 * 1000);
        }
        startLocation();
        running = true;
        handler.removeCallbacks(beat);
        handler.post(beat);
        return START_NOT_STICKY;
    }

    private void promote(String title, String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "On duty", NotificationManager.IMPORTANCE_LOW));
        }
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent tap = open == null ? null : PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
                .setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(getApplicationInfo().icon)
                .setOngoing(true)
                .setContentIntent(tap)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTIFICATION_ID, n);
        } catch (Exception e) {
            // No location permission yet (Android 14 refuses a location service without it): nothing can be sent.
            lastResult = "not_started: " + e.getMessage();
            stopSelf();
        }
    }

    private void startLocation() {
        if (client != null) return;
        client = LocationServices.getFusedLocationProviderClient(this);
        LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 30_000)
                .setMinUpdateIntervalMillis(15_000)
                .build();
        callback = new LocationCallback() {
            @Override
            public void onLocationResult(LocationResult result) {
                Location l = result.getLastLocation();
                if (l != null) lastFix = l;
                // A fix also wakes the beat when the timer was held back by the phone's deep sleep.
                if (System.currentTimeMillis() - lastBeatMs >= intervalMs - 5_000 && handler != null) {
                    handler.removeCallbacks(beat);
                    handler.post(beat);
                }
            }
        };
        try {
            client.requestLocationUpdates(req, callback, thread.getLooper());
        } catch (SecurityException e) {
            lastResult = "no_location_permission";
        }
    }

    private void send() {
        lastBeatMs = System.currentTimeMillis();
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject();
            Location l = lastFix;
            // A fix older than 2 minutes is not sent as the guard's place.
            if (l != null && System.currentTimeMillis() - l.getTime() <= 120_000) {
                body.put("lat", l.getLatitude());
                body.put("lng", l.getLongitude());
                if (l.hasAccuracy()) body.put("accuracyM", Math.round(l.getAccuracy()));
            } else {
                body.put("lat", JSONObject.NULL);
                body.put("lng", JSONObject.NULL);
                body.put("accuracyM", JSONObject.NULL);
            }
            SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            iso.setTimeZone(TimeZone.getTimeZone("UTC"));
            body.put("capturedAt", iso.format(new Date()));
            BatteryManager bm = (BatteryManager) getSystemService(Context.BATTERY_SERVICE);
            int battery = bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            body.put("battery", battery >= 0 && battery <= 100 ? battery : JSONObject.NULL);

            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(20_000);
            c.setReadTimeout(20_000);
            c.setDoOutput(true);
            c.setRequestProperty("content-type", "application/json");
            c.setRequestProperty("authorization", "Bearer " + token);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = c.getOutputStream()) {
                out.write(bytes);
            }
            int status = c.getResponseCode();
            if (status == 401 || status == 403) {
                // The sign-in ended (signed out, ran out, or the phone was retired): stop sending.
                lastResult = "signed_out";
                stopSelf();
                return;
            }
            if (status >= 200 && status < 300) {
                String text = read(c.getInputStream());
                lastResult = "ok " + iso.format(new Date());
                if (!new JSONObject(text).optBoolean("onDuty", true)) {
                    // The shift has ended: the server keeps no location off duty, so the service stops with its notice.
                    lastResult = "off_duty";
                    stopSelf();
                }
            } else {
                lastResult = "http " + status;
            }
        } catch (Exception e) {
            // No network for a moment: the next beat tries again.
            lastResult = "error " + e.getClass().getSimpleName();
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String read(InputStream in) throws java.io.IOException {
        try (InputStream s = in) {
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = s.read(buf)) > 0) b.write(buf, 0, n);
            return b.toString("UTF-8");
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (handler != null) handler.removeCallbacksAndMessages(null);
        if (client != null && callback != null) client.removeLocationUpdates(callback);
        client = null;
        if (thread != null) thread.quitSafely();
        thread = null;
        handler = null;
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
        super.onDestroy();
    }
}
