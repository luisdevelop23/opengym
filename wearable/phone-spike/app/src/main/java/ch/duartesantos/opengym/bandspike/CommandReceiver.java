package ch.duartesantos.opengym.bandspike;

import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import ch.duartesantos.opengym.bandspike.band.BandSync;
import ch.duartesantos.opengym.bandspike.band.MiFitnessLog;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Drives the test bench over adb. The manifest only lets the shell (DUMP permission) call it. */
public class CommandReceiver extends BroadcastReceiver {
    /** In memory only, so repeated tests do not need the log again. */
    private static List<byte[]> keys = new ArrayList<>();
    private static final ExecutorService one = Executors.newSingleThreadExecutor();

    @Override public void onReceive(Context c, Intent i) {
        String cmd = i.getStringExtra("cmd");
        if (cmd == null) return;
        if (!cmd.equals("install") && !cmd.startsWith("sync")) { LinkService.send(c, cmd); return; }
        PendingResult pending = goAsync();
        Context app = c.getApplicationContext();
        one.execute(() -> {
            try {
                File log = new File(app.getFilesDir(), "log.zip");   // put there with run-as
                if (log.exists()) {
                    try (InputStream in = new FileInputStream(log)) { keys = MiFitnessLog.keys(in); }
                    finally { log.delete(); }
                }
                List<BluetoothDevice> bands = Installer.pairedBands(app);
                if (keys.isEmpty() || bands.size() != 1) throw new IOException(keys.size() + " claves, " + bands.size() + " bandas");
                BluetoothDevice band = bands.get(0);
                if (cmd.equals("install")) {
                    Installer.run(app, band, keys, p -> { });
                    Journal.add("OK: MINI APP INSTALADA");
                } else {
                    long t = SystemClock.elapsedRealtime();
                    int n = BandSync.run(() -> Installer.connect(band), keys, app.getPackageName(), cmd.equals("syncopen"),
                        cmd.equals("syncbuzz") ? Events.message("buzz", "id", "b") : Events.ping(), data -> Events.handle(app, data), 900, 6000, Journal::add);
                    Journal.add("OK: CONEXIÓN BREVE, " + n + " mensajes en " + (SystemClock.elapsedRealtime() - t) + " ms");
                }
            } catch (IOException | RuntimeException e) {
                Journal.add("FALLO (" + cmd + "): " + e.getMessage());
            } finally {
                pending.finish();
            }
        });
    }
}
