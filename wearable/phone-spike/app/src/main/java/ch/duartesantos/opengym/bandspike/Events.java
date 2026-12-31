package ch.duartesantos.opengym.bandspike;

import android.content.Context;
import android.os.PowerManager;
import android.os.SystemClock;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads what the mini app says, whichever way it arrived, and decides the reply. */
final class Events {
    private Events() {}
    private static final Set<String> seen = new HashSet<>();
    private static long pingAt;
    private static int pings;

    static byte[] ping() {
        pingAt = SystemClock.elapsedRealtime();
        return message("ping", "id", "p" + ++pings);
    }

    static byte[] message(String kind, String key, Object value) {
        try {
            return new JSONObject().put("v", 1).put("k", kind).put(key, value).toString().getBytes(StandardCharsets.UTF_8);
        } catch (JSONException e) {
            throw new IllegalArgumentException(e);
        }
    }

    /** The acknowledgement to send back, or null. */
    static synchronized byte[] handle(Context c, byte[] data) {
        String screen = c.getSystemService(PowerManager.class).isInteractive() ? "pantalla encendida" : "PANTALLA APAGADA";
        JSONObject m;
        try { m = new JSONObject(new String(data, StandardCharsets.UTF_8)); }
        catch (JSONException e) { Journal.add("Mensaje ilegible de la banda (" + data.length + " bytes)"); return null; }
        String kind = m.optString("k"), id = m.optString("id");
        if (kind.equals("pong")) {
            Journal.add("OK: respuesta de la mini app " + (SystemClock.elapsedRealtime() - pingAt) + " ms después de pedir la conexión (contador " + m.optInt("count") + ")");
            return null;
        }
        if (id.isEmpty()) return null;
        if (seen.add(id)) {
            String detail = kind.equals("tap") ? " contador=" + m.optInt("count")
                : kind.equals("rest_done") ? " la banda lo notó " + m.optLong("lateMs") + " ms tarde" : "";
            Journal.add("<- " + id + " " + kind + detail + " · hace " + (System.currentTimeMillis() - m.optLong("at")) / 1000 + " s · " + screen);
        } else {
            Journal.add("<- repetido, ignorado: " + id);
        }
        // Acknowledge repeats too: the band repeats exactly because it missed the first ack.
        return message("ack", "id", id);
    }
}
