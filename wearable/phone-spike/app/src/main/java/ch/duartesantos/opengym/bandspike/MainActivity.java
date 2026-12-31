package ch.duartesantos.opengym.bandspike;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothDevice;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import ch.duartesantos.opengym.bandspike.band.MiFitnessLog;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/** Test bench for phase 0: one button per thing we need to find out. */
public class MainActivity extends Activity {
    private static final int PICK_LOG = 1;
    private static final String[] MI_FITNESS = {"com.xiaomi.wearable", "com.mi.health"};

    /** Keys stay in memory only and go away with the process. */
    private static List<byte[]> keys = new ArrayList<>();
    private static volatile boolean installing;
    private TextView journal;
    private TextView progress;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        col.setPadding(pad, pad, pad, pad);

        title(col, "1 · Instalar en la banda");
        button(col, "Permisos", this::askPermissions);
        button(col, "Elegir registro de Mi Fitness", this::pickLog);
        button(col, "Abrir ajustes de Mi Fitness (Forzar detención)", this::miFitnessSettings);
        button(col, "Instalar mini app", this::install);
        progress = new TextView(this);
        col.addView(progress);

        title(col, "2 · Probar (con Mi Fitness abierto otra vez)");
        button(col, "Conectar", () -> LinkService.send(this, LinkService.CONNECT));
        button(col, "Ida y vuelta", () -> LinkService.send(this, LinkService.PING));
        button(col, "Abrir mini app en la banda", () -> LinkService.send(this, LinkService.OPEN));
        button(col, "Descanso de 30 s en la banda", () -> LinkService.send(this, LinkService.REST));
        button(col, "Notificación en 30 s", () -> LinkService.send(this, LinkService.NOTIFY));
        button(col, "Detener enlace", () -> LinkService.send(this, LinkService.STOP));

        title(col, "Resultados");
        button(col, "Copiar resultados", () -> getSystemService(ClipboardManager.class)
            .setPrimaryClip(ClipData.newPlainText("openGym Band", Journal.text())));
        journal = new TextView(this);
        journal.setTextIsSelectable(true);
        journal.setTextSize(12);
        col.addView(journal);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(col);
        scroll.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets s = in.getInsets(WindowInsets.Type.systemBars());
                v.setPadding(s.left, s.top, s.right, s.bottom);
            }
            return in;
        });
        setContentView(scroll);
    }

    @Override protected void onStart() { super.onStart(); Journal.listen(this::refresh); refresh(); }
    @Override protected void onStop() { Journal.listen(null); super.onStop(); }
    private void refresh() { journal.setText(Journal.text()); }

    private void title(LinearLayout col, String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(18);
        t.setPadding(0, 32, 0, 8);
        col.addView(t);
    }
    private void button(LinearLayout col, String text, Runnable action) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setOnClickListener(v -> { if (text.equals("Permisos") || ready()) action.run(); });
        col.addView(b);
    }

    private boolean ready() {
        if (Build.VERSION.SDK_INT < 31 || checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) return true;
        Journal.add("Falta el permiso de Bluetooth: pulsa Permisos");
        return false;
    }

    private void askPermissions() {
        List<String> p = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) p.add(Manifest.permission.BLUETOOTH_CONNECT);
        if (Build.VERSION.SDK_INT >= 33) p.add(Manifest.permission.POST_NOTIFICATIONS);
        if (!p.isEmpty()) requestPermissions(p.toArray(new String[0]), 0);
    }

    private void pickLog() {
        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK_LOG);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK_LOG || result != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        Journal.add("Leyendo el registro...");
        new Thread(() -> {
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                List<byte[]> found = MiFitnessLog.keys(in);
                runOnUiThread(() -> {
                    keys = found;
                    Journal.add(found.isEmpty() ? "FALLO: el registro no contiene ninguna clave de banda"
                        : "OK: " + found.size() + " clave(s) encontrada(s); no se guardan");
                });
            } catch (IOException | RuntimeException e) {
                Journal.add("FALLO al leer el registro: " + e.getMessage());
            }
        }).start();
    }

    private void miFitnessSettings() {
        for (String pkg : MI_FITNESS) {
            try {
                getPackageManager().getPackageInfo(pkg, 0);
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)));
                return;
            } catch (PackageManager.NameNotFoundException ignored) { /* try the other edition */ }
        }
        Journal.add("FALLO: Mi Fitness no está instalado");
    }

    @SuppressLint("MissingPermission")
    private void install() {
        if (installing) return;
        if (keys.isEmpty()) { Journal.add("Primero elige el registro de Mi Fitness"); return; }
        List<BluetoothDevice> bands = Installer.pairedBands(this);
        if (bands.isEmpty()) { Journal.add("FALLO: no hay ninguna banda vinculada, o el Bluetooth está apagado"); return; }
        if (bands.size() == 1) { confirm(bands.get(0)); return; }
        String[] names = bands.stream().map(BluetoothDevice::getName).toArray(String[]::new);
        new AlertDialog.Builder(this).setTitle("¿En qué banda?").setItems(names, (d, i) -> confirm(bands.get(i))).show();
    }

    @SuppressLint("MissingPermission")
    private void confirm(BluetoothDevice band) {
        new AlertDialog.Builder(this).setTitle("Instalar en " + band.getName())
            .setMessage("Mi Fitness debe estar detenido. No alejes la banda hasta que termine.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Instalar", (d, i) -> {
                installing = true;
                List<byte[]> use = new ArrayList<>(keys);
                new Thread(() -> {
                    try {
                        Installer.run(getApplicationContext(), band, use, p -> runOnUiThread(() -> progress.setText(p + " %")));
                        Journal.add("OK: MINI APP INSTALADA. Abre Mi Fitness, espera a que conecte y pulsa Conectar");
                    } catch (IOException | RuntimeException e) {
                        Journal.add("FALLO al instalar: " + e.getMessage());
                    } finally {
                        installing = false;
                    }
                }).start();
            }).show();
    }
}
