package ch.duartesantos.opengym.band;

import java.io.*;
import java.net.*;
import java.util.*;
import java.util.zip.CRC32;

/** A band on the other end of a local socket. Written from the wire description, frame by frame. */
final class FakeBand implements Closeable {
    final byte[] key;
    boolean dropFirstAck, corruptFirstReply, chatter, refuseInstall, forgetInstall, hangUpDuringInstall;
    int resumeFrom, dataFrames, throwAway;
    byte[] installed;
    final List<String> outbox = new ArrayList<>();   // what the mini app has queued
    boolean asksStatus, closedApp;
    int hangUpAfterAcks = -1, opensInMs;
    private long openAt;
    final List<String> requests = Collections.synchronizedList(new ArrayList<>());
    final Socket phone;
    private final Socket band;
    private final DataInputStream in;
    private final OutputStream out;
    private byte[] pn, bn;
    private BandCrypto.Keys keys;
    private boolean confirmed;
    String pkg = "";
    int version;
    private int size, seq;
    private final TreeMap<Integer, byte[]> parts = new TreeMap<>();
    private int lastSeq = -1;

    FakeBand(byte[] key) throws IOException {
        this.key = key;
        try (ServerSocket s = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            phone = new Socket(InetAddress.getLoopbackAddress(), s.getLocalPort());
            band = s.accept();
        }
        in = new DataInputStream(new BufferedInputStream(band.getInputStream()));
        out = band.getOutputStream();
        Thread t = new Thread(() -> { try { loop(); } catch (Exception e) { try { band.close(); } catch (IOException ignored) { } } });
        t.setDaemon(true);
        t.start();
    }

    private void loop() throws Exception {
        in.readFully(new byte[11]);
        out.write(new byte[]{(byte) 0xBA, (byte) 0xDC, (byte) 0xFE, 0, 0, 3, 1, 0, 0, 0, 2, (byte) 0xEF});
        while (true) {
            byte[] h = new byte[8];
            in.readFully(h);
            byte[] p = new byte[BandSession.u16(h, 4)];
            in.readFully(p);
            if (BandCrypto.crc16(p, 0, p.length) != BandSession.u16(h, 6)) throw new IOException("bad crc");
            if (h[2] == 2) out.write(BandSession.frame(2, 0, new byte[]{2, 1}));
            if (h[2] != 3) continue;
            dataFrames++;
            if (dropFirstAck) { dropFirstAck = false; continue; }
            out.write(BandSession.frame(1, h[3], new byte[0]));
            if ((h[3] & 0xFF) != lastSeq) { lastSeq = h[3] & 0xFF; handle(p); }
        }
    }

    private void handle(byte[] p) throws Exception {
        if (p[0] == 2) { part(p); return; }
        byte[] m = Arrays.copyOfRange(p, 2, p.length);
        if (p[1] == 2) m = BandCrypto.ctr(keys.phoneToBand, m);
        int type = (int) Wire.getNum(m, 1, 0), id = (int) Wire.getNum(m, 2, -1);
        requests.add(type + "/" + id);
        if (type == 1 && id == 26) {
            pn = Wire.getBytes(Wire.getBytes(Wire.getBytes(m, 3), 30), 1);
            bn = new byte[16];
            new Random(7).nextBytes(bn);
            keys = new BandCrypto.Keys(BandCrypto.hkdf64(key, pn, bn));
            reply(1, 26, 3, Wire.bytes(31, Wire.concat(Wire.bytes(1, bn), Wire.bytes(2, BandCrypto.hmac(keys.bandToPhone, bn, pn)))), false);
        } else if (type == 1 && id == 27) {
            byte[] c = Wire.getBytes(Wire.getBytes(m, 3), 32);
            confirmed = Arrays.equals(Wire.getBytes(c, 1), BandCrypto.hmac(keys.phoneToBand, pn, bn));
            reply(1, 27, 3, Wire.bytes(33, Wire.num(1, confirmed ? 1 : 0)), false);
        } else if (!confirmed || p[1] != 2) {
            throw new IOException("request before authentication");
        } else if (type == 20 && id == 0) {
            byte[] list = Wire.bytes(1, app("com.other", 3));
            if (installed != null && !forgetInstall) list = Wire.concat(list, Wire.bytes(1, app(pkg, version)));
            reply(20, 0, 22, Wire.bytes(1, list), true);
        } else if (type == 20 && id == 1) {
            byte[] r = Wire.getBytes(Wire.getBytes(m, 22), 2);
            pkg = BandSession.text(Wire.getBytes(r, 1));
            version = (int) Wire.getNum(r, 2, 0);
            size = (int) Wire.getNum(r, 3, 0);
            reply(20, 1, 22, Wire.bytes(3, Wire.concat(Wire.num(1, refuseInstall ? 4 : 0), Wire.num(2, 600))), true);
        } else if (type == 20 && id == 4) {
            closedApp = false;
            openAt = System.currentTimeMillis() + opensInMs;
        } else if (type == 20 && id == 7) {
            requests.add("status=" + Wire.getNum(Wire.getBytes(Wire.getBytes(m, 22), 8), 2, 0));
        } else if (type == 20 && id == 8) {
            byte[] c = Wire.getBytes(Wire.getBytes(m, 22), 9);
            if (!Arrays.equals(Wire.getBytes(c, 1), appId())) throw new IOException("wrong app or fingerprint");
            String text = BandSession.text(Wire.getBytes(c, 2));
            if (closedApp || System.currentTimeMillis() < openAt) return;
            if (text.startsWith("ack:")) {
                outbox.remove(text.substring(4));
                if (--hangUpAfterAcks == 0) { band.close(); return; }
            } else {
                if (asksStatus) reply(20, 6, 22, Wire.bytes(5, appId()), true);
                for (String e : new ArrayList<>(outbox))
                    reply(20, 9, 22, Wire.bytes(9, Wire.concat(Wire.bytes(1, appId()), Wire.bytes(2, BandSession.utf8(e)))), true);
            }
        } else if (type == 22 && id == 0) {
            byte[] r = Wire.concat(Wire.num(2, 0), Wire.num(5, 600));
            if (resumeFrom > 0) r = Wire.concat(r, Wire.num(4, size - resumeFrom));
            reply(22, 0, 24, Wire.bytes(2, r), true);
        }
    }

    private byte[] appId() { return Wire.concat(Wire.bytes(1, BandSession.utf8(pkg)), Wire.bytes(2, new byte[]{9, 8, 7})); }

    private static byte[] app(String pkg, int v) {
        return Wire.concat(Wire.bytes(1, BandSession.utf8(pkg)), Wire.bytes(2, new byte[]{9, 8, 7}), Wire.num(3, v), Wire.bytes(5, BandSession.utf8("App")));
    }

    private void part(byte[] p) throws Exception {
        if (hangUpDuringInstall && parts.size() == 2) { band.close(); return; }
        int total = BandSession.u16(p, 2);
        if (p.length > 600) throw new IOException("slice too large");
        parts.put(BandSession.u16(p, 4), Arrays.copyOfRange(p, 6, p.length));
        if (parts.size() < total) return;
        byte[] blob = Wire.concat(parts.values().toArray(new byte[0][]));
        CRC32 crc = new CRC32();
        crc.update(blob, 0, blob.length - 4);
        if (!Arrays.equals(BandSession.le32(crc.getValue()), Arrays.copyOfRange(blob, blob.length - 4, blob.length))) throw new IOException("blob crc");
        if (blob[0] != 0 || blob[1] != 0x40) throw new IOException("blob type");
        installed = throwAway-- > 0 ? null : Arrays.copyOfRange(blob, 22, blob.length - 4);
        parts.clear();
        reply(20, 2, 22, Wire.bytes(4, Wire.bytes(1, BandSession.utf8(pkg))), true);
    }

    private void reply(int type, int id, int field, byte[] body, boolean enc) throws Exception {
        byte[] m = Wire.concat(Wire.num(1, type), Wire.num(2, id), Wire.bytes(field, body));
        byte[] f = BandSession.frame(3, seq++ & 0xFF, Wire.concat(new byte[]{1, (byte) (enc ? 2 : 1)}, enc ? BandCrypto.ctr(keys.bandToPhone, m) : m));
        if (chatter) {   // unrelated traffic, and a frame split across writes
            out.write(BandSession.frame(3, seq++ & 0xFF, new byte[]{1, 1, 8, 2, 16, 1}));
            out.write(BandSession.frame(3, seq++ & 0xFF, new byte[]{1, 1, (byte) 0xFF}));
            out.write(f, 0, 5); out.flush(); Thread.sleep(20); out.write(f, 5, f.length - 5);
            out.write(f);    // and the same frame again
            return;
        }
        if (corruptFirstReply) { corruptFirstReply = false; byte[] bad = f.clone(); bad[bad.length - 1] ^= 1; out.write(bad); }
        out.write(f);
    }

    @Override public void close() throws IOException { band.close(); phone.close(); }
}
