package de.foxvideo.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** Haelt Fox Video beim Rechnen am Leben, auch wenn der Bildschirm aus ist. */
public class RunService extends Service {
    private static final String CH = "fox_run";
    private static final String CH_DONE = "fox_done";
    private static final int ID = 71;
    private static volatile RunService inst;
    private static volatile boolean want;
    private PowerManager.WakeLock wake;

    private static NotificationManager nm(Context c) {
        NotificationManager n = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (n.getNotificationChannel(CH) == null) {
            NotificationChannel a = new NotificationChannel(CH, "Video wird verbessert", NotificationManager.IMPORTANCE_LOW);
            a.setShowBadge(false);
            n.createNotificationChannel(a);
            n.createNotificationChannel(new NotificationChannel(CH_DONE, "Fertige Videos", NotificationManager.IMPORTANCE_DEFAULT));
        }
        return n;
    }

    private static PendingIntent app(Context c) {
        Intent i = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        return PendingIntent.getActivity(c, 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Notification note(Context c, String title, int pct, String text) {
        nm(c);
        return new Notification.Builder(c, CH).setSmallIcon(android.R.drawable.stat_notify_sync_noanim).setContentTitle(title).setContentText(text)
            .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(app(c)).setProgress(100, Math.max(0, pct), pct < 0).build();
    }

    static void start(Context c) {
        want = true;
        try {
            c.startForegroundService(new Intent(c, RunService.class));
        } catch (RuntimeException e) {
            // im Hintergrund nicht erlaubt: rechnet trotzdem weiter, solange die App lebt
        }
    }

    static void progress(Context c, String title, int pct, String text) {
        if (want && inst != null) {
            nm(c).notify(ID, note(c, title, pct, text));
        }
    }

    static void stop() {
        want = false;
        RunService s = inst;
        if (s != null) {
            s.stopForeground(STOP_FOREGROUND_REMOVE);
            s.stopSelf();
        }
    }

    static void done(Context c, String text) {
        nm(c).notify(72, new Notification.Builder(c, CH_DONE).setSmallIcon(android.R.drawable.stat_sys_download_done).setContentTitle("Fox Video")
            .setContentText(text).setAutoCancel(true).setContentIntent(app(c)).build());
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        Notification n = note(this, "Video wird verbessert", -1, "Startet …");
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(ID, n);
            }
        } catch (RuntimeException e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        inst = this;
        if (wake == null) {
            wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FoxVideo:run");
            wake.acquire(10L * 3600 * 1000);
        }
        if (!want) {
            stop();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        inst = null;
        if (wake != null && wake.isHeld()) {
            wake.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }
}
