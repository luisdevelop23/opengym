package ch.duartesantos.opengym.bandspike.band;

import java.io.IOException;
import java.util.List;

/**
 * Installs over a serial channel that is contested. On HyperOS, com.xiaomi.mi_connect_service
 * holds the band's only channel: connecting fails but evicts it, and it comes back two seconds
 * later, evicting us in turn. So: retry quickly, and after a cut carry on from what the band has.
 */
public final class BandInstaller {
    public interface Connector { BandSession connect() throws IOException; }
    private BandInstaller() {}

    static final int TRIES = 12;

    public static void run(Connector connector, List<byte[]> keys, String pkg, int version, byte[] rpk,
                           BandSession.Log log, BandSession.Progress progress) throws IOException {
        IOException last = null;
        for (int i = 1; i <= TRIES; i++) {
            BandSession s;
            try {
                s = connector.connect();
            } catch (IOException e) {
                log.line("Canal ocupado (intento " + i + ")");
                last = e;
                pause(150);
                continue;
            }
            try {
                s.open(keys, "openGym");
                boolean there = false;
                for (BandSession.App a : s.listApps()) there |= a.pkg.equals(pkg) && a.version == version;
                if (there) { log.line("La banda ya tiene la versión " + version); return; }
                log.line("Enviando mini app v" + version + " (" + rpk.length + " bytes)");
                s.install(pkg, version, rpk, progress);
                return;
            } catch (IOException e) {
                pause(200);   // a failed write surfaces slightly before the reader sees the cut
                if (!s.lost()) throw e;   // the band answered no: repeating would not help
                log.line("Conexión cortada (intento " + i + ")");
                last = e;
            } finally {
                s.close();
            }
        }
        throw new IOException("No se pudo mantener la conexión con la banda", last);
    }

    static void pause(long ms) throws IOException {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException("Cancelado", e); }
    }
}
