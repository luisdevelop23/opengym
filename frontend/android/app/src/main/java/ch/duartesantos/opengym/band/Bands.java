package ch.duartesantos.opengym.band;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONException;
import org.json.JSONObject;

/** The phone's side of the Bluetooth link: paired bands, the serial channel and the bundled mini app. */
@SuppressLint("MissingPermission") // every caller goes through allowed()
final class Bands {
    private Bands() {}
    static final String TAG = "openGymBand";
    /** One conversation at a time: the band has a single channel. */
    static final Object CHANNEL = new Object();
    private static final UUID SERIAL = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static volatile String lastGood;

    static boolean allowed(Context c) {
        return Build.VERSION.SDK_INT < 31 || c.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }
    static boolean bluetoothOn(Context c) {
        BluetoothAdapter a = adapter(c);
        return a != null && a.isEnabled();
    }
    private static BluetoothAdapter adapter(Context c) {
        BluetoothManager m = (BluetoothManager) c.getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    /** Paired Xiaomi bands, the one that last worked first. */
    static List<BluetoothDevice> paired(Context c) {
        List<BluetoothDevice> out = new ArrayList<>();
        if (!allowed(c) || !bluetoothOn(c)) return out;
        for (BluetoothDevice d : adapter(c).getBondedDevices()) {
            String n = d.getName() == null ? "" : d.getName().toLowerCase(Locale.ROOT);
            if (n.contains("band") && (n.contains("xiaomi") || n.contains("mi "))) out.add(d.getAddress().equals(lastGood) ? 0 : out.size(), d);
        }
        return out;
    }

    static BandSession connect(BluetoothDevice band) throws IOException {
        BluetoothSocket socket = band.createRfcommSocketToServiceRecord(SERIAL);
        try {
            socket.connect();
            return new BandSession(socket.getInputStream(), socket.getOutputStream(), socket, Bands::log);
        } catch (IOException e) {
            socket.close();
            throw e;
        }
    }

    interface Job { void with(BluetoothDevice band, List<byte[]> keys) throws IOException; }

    /** Runs a job on the paired band. With several, the stored key tells which one it is. */
    static void run(Context c, Job job) throws IOException {
        if (!allowed(c)) throw new BandException("permission", "No Bluetooth permission");
        if (!bluetoothOn(c)) throw new BandException("bluetooth", "Bluetooth is off");
        List<BluetoothDevice> bands = paired(c);
        if (bands.isEmpty()) throw new BandException("unpaired", "No paired band");
        List<byte[]> keys = new BandStore(c).keys();
        if (keys.isEmpty()) throw new BandException("nokey", "No key stored");
        synchronized (CHANNEL) {
            BandException wrong = null;
            for (BluetoothDevice d : bands) {
                try {
                    job.with(d, keys);
                    lastGood = d.getAddress();
                    return;
                } catch (BandException e) {
                    if (!e.code.equals("key")) throw e;
                    wrong = e;
                }
            }
            throw wrong;
        }
    }

    static final class MiniApp {
        final byte[] rpk; final int version;
        MiniApp(byte[] rpk, int version) { this.rpk = rpk; this.version = version; }
    }

    /** The mini app inside this APK, or null in builds made without it. */
    static MiniApp bundled(Context c) {
        try (InputStream in = c.getAssets().open("band.rpk")) {
            byte[] rpk = readAll(in);
            ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(rpk));
            for (ZipEntry e; (e = z.getNextEntry()) != null; ) {
                if (!e.getName().equals("manifest.json")) continue;
                JSONObject m = new JSONObject(new String(readAll(z), StandardCharsets.UTF_8));
                // The band only pairs a mini app with the phone app of the same name.
                return m.optString("package").equals(c.getPackageName()) ? new MiniApp(rpk, m.optInt("versionCode")) : null;
            }
        } catch (IOException | JSONException e) { /* not bundled */ }
        return null;
    }

    /** Installs the mini app and, from then on, keeps only the key that opened this band. */
    static int install(Context c, BandSession.Progress progress) throws IOException {
        MiniApp app = bundled(c);
        if (app == null) throw new BandException("missing", "This build has no mini app");
        run(c, (band, keys) -> {
            BandSession[] last = new BandSession[1];
            BandInstaller.run(() -> last[0] = connect(band), keys, c.getPackageName(), app.version, app.rpk, Bands::log, progress);
            byte[] key = last[0].matchedKey();
            if (keys.size() > 1 && key != null) new BandStore(c).save(Collections.singletonList(key));
        });
        return app.version;
    }

    /** Technical progress only: never keys, addresses or what the messages say. */
    static void log(String line) { Log.i(TAG, line); }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
        return out.toByteArray();
    }
}
