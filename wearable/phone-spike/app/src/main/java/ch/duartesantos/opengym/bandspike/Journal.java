package ch.duartesantos.opengym.bandspike;

import android.os.Handler;
import android.os.Looper;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** On-screen log shared by the activity and the service. Never put a key or full address here. */
final class Journal {
    private Journal() {}
    private static final List<String> lines = new ArrayList<>();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static Runnable listener;

    static synchronized void add(String text) {
        lines.add(new SimpleDateFormat("HH:mm:ss.SSS", Locale.ROOT).format(new Date()) + "  " + text);
        android.util.Log.i("BandSpike", text);
        if (lines.size() > 600) lines.remove(0);
        if (listener != null) main.post(listener);
    }
    static synchronized String text() { return String.join("\n", lines); }
    static synchronized void listen(Runnable r) { listener = r; }
}
