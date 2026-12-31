package ch.duartesantos.opengym.band;

/**
 * Decides when to talk to the band next. The app only says how often and when a rest ends; the
 * waiting happens here because a page in the background cannot keep time.
 *
 * Times are wall-clock milliseconds: rest deadlines are, too.
 */
final class BandPace {
    /** Connecting takes about a second, so start this long before a rest ends. */
    static final long LEAD = 2000;
    static final long RETRY = 2000, GIVE_UP = 30_000;

    private long every = 60_000, overAt, lastEnd;
    private String over, overDone;
    private Long soon;
    private int failures;

    /** A number as JSON hands it over: Integer, Long or Double, depending on its size. */
    static long ms(Object value, long otherwise) { return value instanceof Number ? ((Number) value).longValue() : otherwise; }

    synchronized void plan(long everyMs, String overId, long overAtMs, boolean asSoonAsPossible, long now) {
        every = Math.max(5000, everyMs);
        over = overId;
        overAt = overAtMs;
        if (asSoonAsPossible && soon == null) soon = now;
    }

    /** When the next exchange should start. It may already be in the past. */
    synchronized long due(long now) {
        long at = lastEnd + every * Math.min(4, 1 + failures);
        if (soon != null) at = Math.min(at, failures == 0 ? soon : Math.max(soon, lastEnd + RETRY * failures));
        if (pending(now)) at = Math.min(at, failures == 0 ? overAt - LEAD : Math.max(overAt - LEAD, lastEnd + RETRY));
        return at;
    }

    private boolean pending(long now) { return over != null && !over.equals(overDone) && now < overAt + GIVE_UP; }

    /** Milliseconds until the rest-over notice is due, 0 when it is time, -1 when there is none close by. */
    synchronized long untilOver(long now) {
        if (!pending(now) || overAt - now > LEAD + 500) return -1;
        return Math.max(0, overAt - now);
    }
    synchronized String over() { return over; }
    synchronized boolean overClose(long now) { return untilOver(now) >= 0; }
    synchronized void overDelivered(String id) { overDone = id; }
    synchronized long lateBy(long now) { return now - overAt; }

    synchronized void started() { soon = null; }
    synchronized void ended(boolean ok, long now) {
        lastEnd = now;
        failures = ok ? 0 : failures + 1;
        if (!ok && failures < 5 && soon == null) soon = now;   // what we had to say is still unsaid
    }
}
