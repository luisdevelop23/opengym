package ch.duartesantos.opengym.band;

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
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import ch.duartesantos.opengym.MainActivity;
import ch.duartesantos.opengym.R;
import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Runs only while a workout does, so that Android lets us reach the band with the screen off. It
 * keeps the time and carries messages; what they mean is the app's business (lib/band.js).
 */
public final class BandService extends Service {
    /** The page. It outlives nothing: without it there is nobody to answer the band. */
    interface Page {
        BandTalk.Reply heard(String text) throws IOException;
        void link(boolean ok, String code);
    }
    private static final String CHANNEL_ID = "band";
    private static final int NOTIFICATION = 700;
    static final String TITLE = "title", TEXT = "text";

    static volatile Page page;
    private static final BandPace pace = new BandPace();
    private static volatile String hello;
    private static volatile boolean launch;
    private static volatile BandService running;   // the last one started: an old one must not clear its plan

    private Thread worker;
    private PowerManager.WakeLock wake;
    private volatile boolean stopping;

    static void begin(Context c, String title, String text) {
        launch = true;
        Intent i = new Intent(c, BandService.class).putExtra(TITLE, title).putExtra(TEXT, text);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    }
    static void plan(String helloJson, long every, String overId, long overAt, boolean soon, boolean open) {
        hello = helloJson;
        if (open) launch = true;
        synchronized (pace) {
            long now = System.currentTimeMillis();
            if (overId != null && !overId.equals(pace.over())) Bands.log("Rest notice due in " + (overAt - now) / 1000 + " s");
            pace.plan(every, overId, overAt, soon, now);
            pace.notifyAll();
        }
    }
    static void end(Context c) { c.stopService(new Intent(c, BandService.class)); }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent == null ? null : intent.getStringExtra(TITLE), text = intent == null ? null : intent.getStringExtra(TEXT);
        try {
            ServiceCompat.startForeground(this, NOTIFICATION, notification(title, text),
                Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE : 0);
        } catch (RuntimeException e) {   // no Bluetooth permission, or started from the background
            Bands.log("Not allowed to run: " + e.getClass().getSimpleName());
            stopSelf();
            return START_NOT_STICKY;
        }
        if (worker == null) {
            running = this;
            wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "openGym:band");
            wake.acquire(4 * 60 * 60 * 1000L);
            worker = new Thread(this::loop, "band");
            worker.start();
        }
        return START_NOT_STICKY;
    }

    private Notification notification(String title, String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "Mi Band", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID).setSmallIcon(R.drawable.ic_stat_band)
            .setContentTitle(title == null ? "openGym" : title).setContentText(text)
            .setOngoing(true).setSilent(true).setContentIntent(open).build();
    }

    private void loop() {
        while (!stopping) {
            try {
                synchronized (pace) {
                    long left = hello == null ? 1000 : pace.due(System.currentTimeMillis()) - System.currentTimeMillis();
                    if (left > 0) { pace.wait(left); continue; }
                    pace.started();
                }
                exchange();
            } catch (InterruptedException e) { return; }
        }
    }

    private void exchange() {
        boolean ok = false;
        String code = null;
        String[] said = {null};
        BandTalk.Launch mode = launch ? BandTalk.Launch.ALWAYS
            : pace.overClose(System.currentTimeMillis()) ? BandTalk.Launch.IF_SILENT : BandTalk.Launch.NEVER;
        try {
            boolean[] answered = {false};
            Bands.run(this, (band, keys) -> answered[0] = BandTalk.run(() -> {
                if (stopping) throw new BandException("stopped", "Stopped");
                return Bands.connect(band);
            }, keys, getPackageName(), mode, new BandTalk.Side() {
                @Override public String hello() throws IOException {
                    long wait = pace.untilOver(System.currentTimeMillis());
                    if (wait > 0) BandInstaller.pause(wait);
                    try {
                        long now = System.currentTimeMillis();
                        JSONObject o = new JSONObject(hello).put("now", now);
                        if (pace.untilOver(now) == 0) o.put("over", said[0] = pace.over());
                        return o.toString();
                    } catch (JSONException e) { throw new IOException(e); }
                }
                @Override public BandTalk.Reply heard(String text) throws IOException {
                    if (said[0] != null) {
                        pace.overDelivered(said[0]);
                        said[0] = null;
                        Bands.log("Rest notice confirmed " + pace.lateBy(System.currentTimeMillis()) + " ms after the end");
                    }
                    launch = false;
                    Page p = page;
                    return p == null ? new BandTalk.Reply(null, true) : p.heard(text);
                }
            }, Bands::log));
            ok = answered[0];
            if (!ok) code = "closed";   // the band is there; the mini app is not open
        } catch (BandException e) {
            code = e.code;
        } catch (IOException | RuntimeException e) {
            code = "busy";
            Bands.log("Failed: " + e.getMessage());
        }
        // With the mini app closed on purpose the band was still reached: no hurry to ask again.
        synchronized (pace) { pace.ended(ok || ("closed".equals(code) && !launch), System.currentTimeMillis()); }
        Bands.log("Exchange " + (ok ? "ok" : code) + (((PowerManager) getSystemService(POWER_SERVICE)).isInteractive() ? "" : ", screen off"));
        Page p = page;
        if (p != null && !stopping) p.link(ok, code);
    }

    /** Swiped away from recents: the page is gone. The band keeps its queue for the next time. */
    @Override public void onTaskRemoved(Intent root) { stopSelf(); }

    @Override public void onDestroy() {
        stopping = true;
        if (running == this) { running = null; hello = null; launch = false; }
        if (worker != null) worker.interrupt();
        if (wake != null && wake.isHeld()) wake.release();
        super.onDestroy();
    }
}
