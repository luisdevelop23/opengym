package ch.duartesantos.opengym.bandspike.band;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.zip.CRC32;

/**
 * Direct session with a Xiaomi Vela band over an already open Bluetooth serial stream, used only
 * to install the mini app. Everyday messages go through Mi Fitness instead.
 *
 * Has no Android dependency, so the whole exchange runs against a fake band in unit tests.
 *
 * Protocol facts (framing, message numbers, key schedule) come from RideBand,
 * https://github.com/jthmz/rideband, MIT, Copyright (c) 2026 JT. See wearable/THIRD_PARTY.md.
 */
public final class BandSession implements Closeable {
    public interface Log { void line(String text); }
    public interface Progress { void percent(int value); }

    public static final class App {
        public final String pkg, name;
        public final int version;
        final byte[] fingerprint;
        App(String pkg, String name, int version, byte[] fingerprint) {
            this.pkg = pkg; this.name = name; this.version = version; this.fingerprint = fingerprint;
        }
        byte[] id() { return Wire.concat(Wire.bytes(1, utf8(pkg)), Wire.bytes(2, fingerprint)); }
    }

    /** Something a mini app sent. No data means it is asking whether its phone app is there. */
    static final class Message {
        final String pkg;
        final byte[] data;
        Message(String pkg, byte[] data) { this.pkg = pkg; this.data = data; }
    }

    private static final byte[] PROBE = {(byte) 0xBA, (byte) 0xDC, (byte) 0xFE, 0, (byte) 0xC0, 3, 0, 0, 0, 0, (byte) 0xEF};
    private static final byte[] LINK_START = {1, 1, 3, 0, 1, 0, 0, 2, 2, 0, 0, (byte) 0xFC, 3, 2, 0, 0x20, 0, 4, 2, 0, 0x10, 0x27};
    private static final int NAK = 0, ACK = 1, CMD = 2, DATA = 3;
    private static final int ACCOUNT = 1, APPS = 20, MASS = 22;
    private static final int RPK = 0x40;
    private static final int MAX_FRAME = 16 * 1024;

    private final InputStream in;
    private final OutputStream out;
    private final Closeable transport;
    private final Log log;
    private final long timeoutMs;

    private final CountDownLatch probed = new CountDownLatch(1);
    private final CountDownLatch linkStarted = new CountDownLatch(1);
    private final BlockingQueue<int[]> acks = new LinkedBlockingQueue<>();
    private final Map<Integer, BlockingQueue<byte[]>> waiting = new ConcurrentHashMap<>();
    private final BlockingQueue<Message> inbox = new LinkedBlockingQueue<>();
    private volatile BandCrypto.Keys keys;
    private volatile boolean closed;
    private int txSeq;
    private int lastRxSeq = -1;
    private byte[] lastRx = new byte[0];

    public BandSession(InputStream in, OutputStream out, Closeable transport, Log log) {
        this(in, out, transport, log, 10_000);
    }

    BandSession(InputStream in, OutputStream out, Closeable transport, Log log, long timeoutMs) {
        this.in = in; this.out = out; this.transport = transport; this.log = log; this.timeoutMs = timeoutMs;
    }

    /** Handshake. Every candidate key is checked locally, so a wrong one is never used on the band. */
    public void open(List<byte[]> candidateKeys, String phoneName) throws IOException {
        Thread reader = new Thread(this::readLoop, "band-reader");
        reader.setDaemon(true);
        reader.start();

        write(PROBE);
        await(probed, "La banda no respondió a la consulta de versión");
        write(frame(CMD, 0, LINK_START));
        await(linkStarted, "La banda no abrió el enlace");
        try {
            authenticate(candidateKeys, phoneName);
        } catch (GeneralSecurityException e) {
            throw new IOException("Error de cifrado: " + e.getMessage(), e);
        }
        log.line("Sesión autenticada con la banda");
    }

    private void authenticate(List<byte[]> candidates, String phoneName) throws IOException, GeneralSecurityException {
        byte[] phoneNonce = new byte[16];
        new SecureRandom().nextBytes(phoneNonce);
        byte[] reply = request(ACCOUNT, 26, Wire.bytes(30, Wire.bytes(1, phoneNonce)), false);
        byte[] verify = need(Wire.getBytes(reply, 31), "verificación de la banda");
        byte[] bandNonce = need(Wire.getBytes(verify, 1), "nonce de la banda");
        byte[] bandMac = need(Wire.getBytes(verify, 2), "firma de la banda");

        BandCrypto.Keys match = null;
        for (byte[] key : candidates) {
            BandCrypto.Keys k = new BandCrypto.Keys(BandCrypto.hkdf64(key, phoneNonce, bandNonce));
            if (MessageDigest.isEqual(bandMac, BandCrypto.hmac(k.bandToPhone, bandNonce, phoneNonce))) { match = k; break; }
        }
        if (match == null) throw new IOException("Ninguna clave del registro corresponde a esta banda. Exporta un registro nuevo.");

        byte[] phoneMac = BandCrypto.hmac(match.phoneToBand, phoneNonce, bandNonce);
        // osType 0 = Android must be sent explicitly.
        byte[] device = Wire.concat(Wire.num(1, 0), Wire.bytes(3, utf8(phoneName)), Wire.num(4, 0xFFFFFFFFL));
        byte[] sealed = BandCrypto.ccm(match.phoneToBand, Arrays.copyOf(match.phoneNonce4, 12), device);
        byte[] confirm = Wire.bytes(32, Wire.concat(Wire.bytes(1, phoneMac), Wire.bytes(2, sealed)));
        byte[] done = need(Wire.getBytes(request(ACCOUNT, 27, confirm, false), 33), "confirmación de la banda");
        if (Wire.getNum(done, 1, 0) != 1) throw new IOException("La banda rechazó la conexión");
        keys = match;
    }

    public List<App> listApps() throws IOException {
        byte[] list = Wire.getBytes(request(APPS, 0, new byte[0], true), 1);
        List<App> apps = new ArrayList<>();
        if (list == null) return apps;
        for (Wire.Field f : Wire.parse(list)) {
            if (f.number != 1 || f.data == null) continue;
            byte[] fp = Wire.getBytes(f.data, 2);
            apps.add(new App(text(Wire.getBytes(f.data, 1)), text(Wire.getBytes(f.data, 5)), (int) Wire.getNum(f.data, 3, 0), fp == null ? new byte[0] : fp));
        }
        return apps;
    }

    /** Sends the package and only returns once the band itself lists that version as installed. */
    public void install(String pkg, int version, byte[] rpk, Progress progress) throws IOException {
        byte[] ask = Wire.concat(Wire.bytes(1, utf8(pkg)), Wire.num(2, version), Wire.num(3, rpk.length));
        byte[] ready = need(Wire.getBytes(request(APPS, 1, Wire.bytes(2, ask), true), 3), "respuesta de instalación");
        long status = Wire.getNum(ready, 1, 0);
        if (status != 0) throw new IOException("La banda no aceptó la instalación (código " + status + ")");

        byte[] md5 = digest("MD5", rpk);
        byte[] prep = Wire.concat(Wire.num(1, RPK), Wire.bytes(2, md5), Wire.num(3, rpk.length));
        byte[] mass = need(Wire.getBytes(request(MASS, 0, Wire.bytes(1, prep), true), 2), "respuesta de transferencia");
        status = Wire.getNum(mass, 2, 0);
        if (status != 0) throw new IOException("La banda no aceptó la transferencia (código " + status + ")");

        log.line("Transferencia: faltan " + Wire.getNum(mass, 4, -1) + " de " + rpk.length + ", bloque " + Wire.getNum(mass, 5, -1) + "/" + Wire.getNum(ready, 2, -1));
        // The band can ask to resume an interrupted transfer of the same file.
        long left = Wire.getNum(mass, 4, rpk.length);
        int remaining = left > 0 && left <= rpk.length ? (int) left : rpk.length;
        long slice = Wire.getNum(mass, 5, 0);
        if (slice <= 0) slice = Wire.getNum(ready, 2, 0);
        if (slice <= 0) slice = 1024;
        int part = (int) Math.max(256, Math.min(4090, slice - 6));

        byte[] head = Wire.concat(new byte[]{0, RPK}, md5, le32(remaining), Arrays.copyOfRange(rpk, rpk.length - remaining, rpk.length));
        CRC32 crc = new CRC32();
        crc.update(head, 0, head.length);
        byte[] blob = Wire.concat(head, le32(crc.getValue()));

        BlockingQueue<byte[]> result = expect(APPS, 2);
        int parts = (blob.length + part - 1) / part;
        for (int i = 0; i < parts; i++) {
            byte[] chunk = Arrays.copyOfRange(blob, i * part, Math.min(blob.length, (i + 1) * part));
            sendData(Wire.concat(new byte[]{2, 1}, le16(parts), le16(i + 1), chunk));
            progress.percent((i + 1) * 100 / parts);
        }
        byte[] report = take(result, APPS, 2, timeoutMs * 4);
        byte[] detail = report == null ? null : Wire.getBytes(report, 4);
        long code = detail == null ? -1 : Wire.getNum(detail, 2, -1);
        log.line("Informe de instalación: código " + code);

        // The code is not documented, so the installed list decides. It can lag behind the report.
        List<App> apps = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            apps = listApps();
            for (App a : apps) if (a.pkg.equals(pkg) && a.version == version) return;
            try { Thread.sleep(Math.min(timeoutMs, 700)); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException("Cancelado", e); }
        }
        for (App a : apps) log.line("  en la banda: " + a.pkg + " v" + a.version);
        throw new IOException("La banda recibió la mini app pero no la instaló (código " + code + ")");
    }

    // ---- mini app messages ----

    void send(App app, byte[] data) throws IOException {
        post(APPS, 8, Wire.bytes(9, Wire.concat(Wire.bytes(1, app.id()), Wire.bytes(2, data))), true);
    }

    void phoneStatus(App app, boolean connected) throws IOException {
        post(APPS, 7, Wire.bytes(8, Wire.concat(Wire.bytes(1, app.id()), Wire.num(2, connected ? 1 : 2))), true);
    }

    void launch(App app) throws IOException {
        post(APPS, 4, Wire.bytes(6, Wire.concat(Wire.bytes(1, app.id()), Wire.bytes(2, utf8(app.pkg)))), true);
    }

    /** Next message from any mini app, or null if none arrives in time. */
    Message next(long ms) throws IOException {
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ms);
        try {
            do {
                Message m = inbox.poll(50, TimeUnit.MILLISECONDS);
                if (m != null) return m;
                if (closed) throw new IOException("Se perdió la conexión con la banda");
            } while (System.nanoTime() < end);
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Cancelado", e);
        }
    }

    // ---- requests ----

    private byte[] request(int type, int id, byte[] body, boolean encrypted) throws IOException {
        BlockingQueue<byte[]> q = expect(type, id);
        post(type, id, body, encrypted);
        byte[] reply = take(q, type, id, timeoutMs);
        if (reply == null) throw new IOException("La banda no respondió (" + type + "/" + id + ")");
        return reply;
    }

    private void post(int type, int id, byte[] body, boolean encrypted) throws IOException {
        byte[] packet = Wire.concat(Wire.num(1, type), Wire.num(2, id), Wire.bytes(bodyField(type), body));
        BandCrypto.Keys k = keys;
        if (encrypted && k == null) throw new IOException("Sesión no autenticada");
        try {
            sendData(Wire.concat(new byte[]{1, (byte) (encrypted ? 2 : 1)}, encrypted ? BandCrypto.ctr(k.phoneToBand, packet) : packet));
        } catch (GeneralSecurityException e) {
            throw new IOException(e);
        }
    }

    private static int bodyField(int type) { return type == ACCOUNT ? 3 : type == APPS ? 22 : 24; }

    private BlockingQueue<byte[]> expect(int type, int id) {
        BlockingQueue<byte[]> q = new LinkedBlockingQueue<>();
        waiting.put(type << 8 | id, q);
        return q;
    }

    private byte[] take(BlockingQueue<byte[]> q, int type, int id, long ms) throws IOException {
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ms);
        try {
            while (System.nanoTime() < end) {
                byte[] r = q.poll(100, TimeUnit.MILLISECONDS);
                if (r != null) return r;
                if (closed) throw new IOException("Se perdió la conexión con la banda");
            }
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Cancelado", e);
        } finally {
            waiting.remove(type << 8 | id, q);
        }
    }

    private void await(CountDownLatch latch, String error) throws IOException {
        try {
            long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
            while (!latch.await(100, TimeUnit.MILLISECONDS)) {
                if (closed) throw new IOException("Se perdió la conexión con la banda");
                if (System.nanoTime() > end) throw new IOException(error);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Cancelado", e);
        }
    }

    // ---- frames: A5 A5 | type | seq | len16 | crc16 | payload ----

    private synchronized void sendData(byte[] payload) throws IOException {
        int seq = txSeq++ & 0xFF;
        byte[] f = frame(DATA, seq, payload);
        acks.clear();
        for (int attempt = 0; attempt < 4; attempt++) {
            write(f);
            long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(Math.min(timeoutMs, 2500));
            try {
                while (System.nanoTime() < end) {
                    int[] a = acks.poll(100, TimeUnit.MILLISECONDS);
                    if (closed) throw new IOException("Se perdió la conexión con la banda");
                    if (a == null) continue;
                    if (a[0] == ACK && a[1] == seq) return;
                    if (a[0] == NAK) { Thread.sleep(40); break; }
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("Cancelado", e);
            }
        }
        throw new IOException("La banda no confirmó los datos enviados");
    }

    static byte[] frame(int type, int seq, byte[] payload) {
        return Wire.concat(new byte[]{(byte) 0xA5, (byte) 0xA5, (byte) type, (byte) seq},
            le16(payload.length), le16(BandCrypto.crc16(payload, 0, payload.length)), payload);
    }

    private void write(byte[] data) throws IOException {
        synchronized (out) { out.write(data); out.flush(); }
    }

    private void readLoop() {
        byte[] buf = new byte[4096];
        byte[] pending = new byte[0];
        try {
            int n;
            while ((n = in.read(buf)) >= 0) {
                pending = drain(Wire.concat(pending, Arrays.copyOf(buf, n)));
            }
        } catch (IOException e) {
            if (!closed) log.line("Conexión cerrada: " + e.getMessage());
        } catch (RuntimeException e) {
            log.line("Mensaje no válido de la banda: " + e.getMessage());
        } finally {
            closed = true;
        }
    }

    /** Handles every complete frame and returns the unread tail. */
    private byte[] drain(byte[] b) throws IOException {
        int pos = 0;
        while (b.length - pos >= 8) {
            if (b[pos] != (byte) 0xA5 || b[pos + 1] != (byte) 0xA5) {
                if (probed.getCount() > 0 && b[pos] == PROBE[0] && b[pos + 1] == PROBE[1] && b[pos + 2] == PROBE[2]) {
                    int end = pos + 7;
                    while (end < b.length && b[end] != (byte) 0xEF) end++;
                    if (end == b.length) break;
                    probed.countDown();
                    pos = end + 1;
                    continue;
                }
                pos++;
                continue;
            }
            probed.countDown();
            int type = b[pos + 2] & 0x0F, seq = b[pos + 3] & 0xFF, len = u16(b, pos + 4);
            boolean noAck = (b[pos + 2] & 0x10) != 0;
            if (len > MAX_FRAME) { pos += 2; continue; }
            if (b.length - pos < 8 + len) break;
            if (u16(b, pos + 6) != BandCrypto.crc16(b, pos + 8, len)) {
                if (type == DATA && !noAck) write(frame(NAK, seq, new byte[0]));
                pos += 2;
                continue;
            }
            byte[] payload = Arrays.copyOfRange(b, pos + 8, pos + 8 + len);
            pos += 8 + len;
            if (type == ACK || type == NAK) acks.add(new int[]{type, seq});
            else if (type == CMD && len > 0 && payload[0] == 2) linkStarted.countDown();
            else if (type == DATA) {
                if (!noAck) write(frame(ACK, seq, new byte[0]));
                boolean repeated = seq == lastRxSeq && Arrays.equals(payload, lastRx);
                lastRxSeq = seq;
                lastRx = payload;
                if (!repeated) receive(payload);
            }
        }
        return Arrays.copyOfRange(b, pos, b.length);
    }

    private void receive(byte[] l2) {
        if (l2.length < 2 || l2[0] != 1) return;
        byte[] body = Arrays.copyOfRange(l2, 2, l2.length);
        try {
            if (l2[1] == 2) {
                BandCrypto.Keys k = keys;
                if (k == null) return;
                body = BandCrypto.ctr(k.bandToPhone, body);
            }
            int type = (int) Wire.getNum(body, 1, 0), id = (int) Wire.getNum(body, 2, 0);
            byte[] payload = Wire.getBytes(body, bodyField(type));
            if (payload == null) payload = new byte[0];
            BlockingQueue<byte[]> q = waiting.get(type << 8 | id);
            if (q != null) q.add(payload);
            else if (type == APPS && (id == 6 || id == 9)) {
                byte[] m = id == 9 ? Wire.getBytes(payload, 9) : payload;
                byte[] who = m == null ? null : Wire.getBytes(m, id == 9 ? 1 : 5);
                byte[] data = id == 9 && m != null ? Wire.getBytes(m, 2) : null;
                if (who != null && (id == 6 || data != null)) inbox.add(new Message(text(Wire.getBytes(who, 1)), data));
            }
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            log.line("Se ignoró un mensaje ilegible de la banda");
        }
    }

    /** True once the connection itself is gone, as opposed to the band refusing something. */
    boolean lost() { return closed; }

    @Override public void close() {
        closed = true;
        keys = null;
        try { transport.close(); } catch (IOException ignored) { /* already gone */ }
    }

    // ---- helpers ----

    private static byte[] need(byte[] v, String what) throws IOException {
        if (v == null) throw new IOException("Falta un dato: " + what);
        return v;
    }
    static byte[] digest(String alg, byte[] d) throws IOException {
        try { return MessageDigest.getInstance(alg).digest(d); } catch (GeneralSecurityException e) { throw new IOException(e); }
    }
    static byte[] utf8(String s) { return s.getBytes(StandardCharsets.UTF_8); }
    static String text(byte[] b) { return b == null ? "" : new String(b, StandardCharsets.UTF_8); }
    static byte[] le16(int v) { return new byte[]{(byte) v, (byte) (v >>> 8)}; }
    static byte[] le32(long v) { return new byte[]{(byte) v, (byte) (v >>> 8), (byte) (v >>> 16), (byte) (v >>> 24)}; }
    static int u16(byte[] b, int o) { return (b[o] & 0xFF) | (b[o + 1] & 0xFF) << 8; }
}
