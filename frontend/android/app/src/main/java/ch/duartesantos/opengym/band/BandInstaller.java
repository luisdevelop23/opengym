package ch.duartesantos.opengym.band;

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
    static long REST = 4000;

    public static void run(Connector connector, List<byte[]> keys, String pkg, int version, byte[] rpk,
                           BandSession.Log log, BandSession.Progress progress) throws IOException {
        IOException last = null;
        int thrownAway = 0;
        for (int i = 1; i <= TRIES; i++) {
            BandSession s;
            try {
                s = connector.connect();
            } catch (IOException e) {
                log.line("Channel busy, try " + i);
                last = e;
                pause(150);
                continue;
            }
            try {
                s.open(keys, "openGym");
                boolean there = false;
                for (BandSession.App a : s.listApps()) if (a.pkg.equals(pkg)) {
                    log.line("On the band: version " + a.version + ", here: " + version);
                    there |= a.version == version;
                }
                if (there) return;
                if (s.install(pkg, version, rpk, progress)) return;
                // Seen after a transfer pieced together from several connections. A whole one works.
                log.line("The band did not keep it");
                if (++thrownAway >= 3) throw new BandException("refused", "The band received the mini app but did not install it");
            } catch (IOException e) {
                pause(200);   // a failed write surfaces slightly before the reader sees the cut
                // Right after a cut the band may still be busy with the package it already got.
                if (e instanceof BandException && "refused".equals(((BandException) e).code) && last != null && ++thrownAway < 3) {
                    log.line("Refused after a cut, try " + i + ": " + e.getMessage());
                    s.close();   // the band needs its channel to finish
                    pause(REST);
                    continue;
                }
                if (e instanceof BandException || !s.lost()) throw e;   // the band answered no: repeating would not help
                log.line("Cut off, try " + i);
                last = e;
            } finally {
                s.close();
            }
        }
        throw new BandException("busy", "Could not hold the connection to the band", last);
    }

    static void pause(long ms) throws IOException {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException("Cancelled", e); }
    }
}
