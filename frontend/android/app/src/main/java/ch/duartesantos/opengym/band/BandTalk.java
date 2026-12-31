package ch.duartesantos.opengym.band;

import java.io.IOException;
import java.util.List;

/**
 * One short exchange with the mini app: connect, say hello, answer what it says and let go of the
 * channel, which Mi Fitness needs too. The band keeps whatever has not been acknowledged, so a cut
 * halfway costs nothing but another round.
 */
final class BandTalk {
    static final class Reply {
        final String text;      // null for nothing to say
        final boolean done;
        Reply(String text, boolean done) { this.text = text; this.done = done; }
    }
    interface Side {
        /** The first thing to say. Asked for again after a cut, right before it is sent. */
        String hello() throws IOException;
        Reply heard(String text) throws IOException;
    }
    enum Launch { NEVER, IF_SILENT, ALWAYS }

    static final long ANSWER_MS = 1500, OPEN_MS = 6000, TALK_MS = 8000, CONNECT_MS = 15_000;
    private BandTalk() {}

    /** True when the mini app answered. False when the band is there but the mini app is not running. */
    static boolean run(BandInstaller.Connector connector, List<byte[]> keys, String pkg, Launch launch,
                       Side side, BandSession.Log log) throws IOException {
        return run(connector, keys, pkg, launch, side, log, ANSWER_MS, OPEN_MS, CONNECT_MS);
    }

    static boolean run(BandInstaller.Connector connector, List<byte[]> keys, String pkg, Launch launch,
                       Side side, BandSession.Log log, long answerMs, long openMs, long connectMs) throws IOException {
        long giveUp = System.nanoTime() + connectMs * 1_000_000;
        boolean opened = launch == Launch.NEVER, answered = false;
        IOException last = null;
        do {
            BandSession s;
            try {
                s = connector.connect();
            } catch (IOException e) {
                last = e;
                BandInstaller.pause(150);
                continue;
            }
            try {
                s.open(keys, "openGym");
                BandSession.App app = null;
                for (BandSession.App a : s.listApps()) if (a.pkg.equals(pkg)) app = a;
                if (app == null) throw new BandException("missing", "The mini app is not on the band");
                if (launch == Launch.ALWAYS && !opened) log.line("On the band: version " + app.version);
                if (launch == Launch.ALWAYS && !opened) { log.line("Opening the mini app"); start(s, app); opened = true; }
                s.phoneStatus(app, true);
                s.send(app, BandSession.utf8(side.hello()));

                boolean heard = false;
                long now = System.nanoTime(), end = now + TALK_MS * 1_000_000, patience = now + answerMs * 1_000_000;
                if (opened && launch != Launch.NEVER) patience = now + openMs * 1_000_000;
                while ((now = System.nanoTime()) < end) {
                    BandSession.Message m = s.next(heard ? answerMs : Math.min(answerMs, 600));
                    if (m == null) {
                        if (heard) break;
                        if (System.nanoTime() > patience) {
                            if (opened) break;
                            start(s, app);
                            opened = true;
                            patience = System.nanoTime() + openMs * 1_000_000;
                            end = patience + TALK_MS * 1_000_000;
                        } else if (launch == Launch.NEVER || !opened) continue;
                        // Still loading, and what is said meanwhile is lost: say it again.
                        s.phoneStatus(app, true);
                        s.send(app, BandSession.utf8(side.hello()));
                        continue;
                    }
                    if (!m.pkg.equals(pkg)) continue;
                    if (m.data == null) {   // "is the phone there?": the mini app has just started
                        s.phoneStatus(app, true);
                        if (!heard) s.send(app, BandSession.utf8(side.hello()));
                        continue;
                    }
                    if (!heard) log.line("Mini app answered");
                    heard = answered = true;
                    Reply r = side.heard(BandSession.text(m.data));
                    if (r.text != null) s.send(app, BandSession.utf8(r.text));
                    if (r.done) break;
                }
                s.phoneStatus(app, false);
                return answered;
            } catch (IOException e) {
                BandInstaller.pause(200);   // a failed write surfaces slightly before the reader sees the cut
                if (!s.lost()) throw e;
                log.line("Cut off, answered=" + answered);
                last = e;
            } finally {
                s.close();
            }
        } while (System.nanoTime() < giveUp);
        if (answered) return true;   // it was reached; what is missing goes in the next round
        throw new BandException("busy", "Could not reach the band", last);
    }

    private static void start(BandSession s, BandSession.App app) throws IOException {
        s.launch(app);
        BandInstaller.pause(700);
    }
}
