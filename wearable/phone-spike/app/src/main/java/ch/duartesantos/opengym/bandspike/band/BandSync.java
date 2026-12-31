package ch.duartesantos.opengym.bandspike.band;

import java.io.IOException;
import java.util.List;

/**
 * One short exchange with the mini app: connect, say we are here, take what the band has queued,
 * acknowledge it and let go of the channel. The band keeps everything unacknowledged, so losing
 * the connection halfway costs nothing but another round.
 */
public final class BandSync {
    /** Returns the reply for a message, or null for none. */
    public interface Handler { byte[] onMessage(byte[] data); }

    private static final int CONNECTS = 12;
    private BandSync() {}

    /** Number of messages received. Ends when the band goes quiet, or after maxMs. */
    public static int run(BandInstaller.Connector connector, List<byte[]> keys, String pkg, boolean launch, byte[] hello,
                          Handler handler, long quietMs, long maxMs, BandSession.Log log) throws IOException {
        IOException last = null;
        for (int i = 1; i <= CONNECTS; i++) {
            BandSession s;
            try {
                s = connector.connect();
            } catch (IOException e) {
                last = e;
                BandInstaller.pause(150);
                continue;
            }
            int received = 0;
            try {
                s.open(keys, "openGym");
                BandSession.App app = null;
                for (BandSession.App a : s.listApps()) if (a.pkg.equals(pkg)) app = a;
                if (app == null) throw new IOException("La mini app no está instalada en la banda");
                if (launch) { s.launch(app); BandInstaller.pause(700); }
                s.phoneStatus(app, true);
                s.send(app, hello);
                log.line("Canal abierto; mensaje enviado a la mini app");

                long end = System.nanoTime() + maxMs * 1_000_000;
                while (System.nanoTime() < end) {
                    BandSession.Message m = s.next(quietMs);
                    if (m == null) break;
                    if (!m.pkg.equals(pkg)) continue;
                    if (m.data == null) { s.phoneStatus(app, true); continue; }   // "is the phone there?"
                    received++;
                    byte[] reply = handler.onMessage(m.data);
                    if (reply != null) s.send(app, reply);
                }
                s.phoneStatus(app, false);
                return received;
            } catch (IOException e) {
                BandInstaller.pause(200);
                if (!s.lost()) throw e;
                log.line("Conexión cortada tras " + received + " mensajes");
                if (received > 0) return received;
                last = e;
            } finally {
                s.close();
            }
        }
        throw new IOException("No se pudo hablar con la banda", last);
    }
}
