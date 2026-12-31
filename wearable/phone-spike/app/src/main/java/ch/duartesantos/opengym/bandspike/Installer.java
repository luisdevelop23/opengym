package ch.duartesantos.opengym.bandspike;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import ch.duartesantos.opengym.bandspike.band.BandInstaller;
import ch.duartesantos.opengym.bandspike.band.BandSession;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONException;
import org.json.JSONObject;

/** Opens the Bluetooth serial link to an already paired band and installs the bundled mini app. */
@SuppressLint("MissingPermission") // MainActivity asks before anything here runs
final class Installer {
    private Installer() {}
    private static final UUID SERIAL = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    static List<BluetoothDevice> pairedBands(Context c) {
        List<BluetoothDevice> out = new ArrayList<>();
        BluetoothAdapter a = c.getSystemService(BluetoothManager.class).getAdapter();
        if (a == null || !a.isEnabled()) return out;
        for (BluetoothDevice d : a.getBondedDevices()) {
            String n = d.getName() == null ? "" : d.getName().toLowerCase(Locale.ROOT);
            if (n.contains("band") && (n.contains("xiaomi") || n.contains("mi "))) out.add(d);
        }
        return out;
    }

    static void run(Context c, BluetoothDevice band, List<byte[]> keys, BandSession.Progress progress) throws IOException {
        byte[] rpk;
        try (InputStream in = c.getAssets().open("band.rpk")) { rpk = readAll(in); }
        JSONObject manifest = manifest(rpk);
        String pkg = manifest.optString("package");
        int version = manifest.optInt("versionCode");
        if (!pkg.equals(c.getPackageName()) || version <= 0) throw new IOException("La mini app incluida no corresponde a esta app");

        Journal.add("Abriendo Bluetooth con " + band.getName());
        BandInstaller.run(() -> connect(band), keys, pkg, version, rpk, Journal::add, progress);
    }

    static BandSession connect(BluetoothDevice band) throws IOException {
        BluetoothSocket socket = band.createRfcommSocketToServiceRecord(SERIAL);
        try {
            socket.connect();
            return new BandSession(socket.getInputStream(), socket.getOutputStream(), socket, Journal::add);
        } catch (IOException e) {
            socket.close();
            throw e;
        }
    }

    private static JSONObject manifest(byte[] rpk) throws IOException {
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(rpk))) {
            for (ZipEntry e; (e = z.getNextEntry()) != null; )
                if (e.getName().equals("manifest.json")) return new JSONObject(new String(readAll(z), StandardCharsets.UTF_8));
        } catch (JSONException e) {
            throw new IOException("Mini app dañada", e);
        }
        throw new IOException("Mini app sin manifest.json");
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
        return out.toByteArray();
    }
}
