package ch.duartesantos.opengym.bandspike.band;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Finds the band keys in a Mi Fitness log export (.zip or a single .log). Nothing is written to
 * disk or to the app log. A log can hold keys of several devices, so all are returned, newest
 * first, and the handshake picks the one that belongs to the connected band.
 */
public final class MiFitnessLog {
    private MiFitnessLog() {}

    private static final Pattern KEY = Pattern.compile("(?i)encrypt_?key\\\\?[\"']?\\s*[:=]\\s*\\\\?[\"']?([0-9a-f]{32})(?![0-9a-f])");
    private static final long MAX_BYTES = 300L * 1024 * 1024;

    public static List<byte[]> keys(InputStream raw) throws IOException {
        List<String> found = new ArrayList<>();
        BufferedInputStream in = new BufferedInputStream(new Limited(raw));
        in.mark(4);
        boolean zip = in.read() == 'P' && in.read() == 'K';
        in.reset();
        if (zip) {
            ZipInputStream z = new ZipInputStream(in);
            for (ZipEntry e; (e = z.getNextEntry()) != null; ) if (!e.isDirectory()) scan(new Limited(z), found);
        } else {
            scan(in, found);
        }
        List<byte[]> out = new ArrayList<>();
        for (int i = found.size() - 1; i >= 0; i--) out.add(hex(found.get(i)));
        return out;
    }

    private static void scan(InputStream in, List<String> found) throws IOException {
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        for (String line; (line = r.readLine()) != null; ) {
            Matcher m = KEY.matcher(line);
            while (m.find()) {
                String k = m.group(1).toLowerCase(java.util.Locale.ROOT);
                found.remove(k);
                found.add(k);
            }
        }
    }

    private static byte[] hex(String s) {
        byte[] b = new byte[s.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        return b;
    }

    /** Stops a wrong or hostile file from being read without end. */
    private static final class Limited extends java.io.FilterInputStream {
        private long left = MAX_BYTES;
        Limited(InputStream in) { super(in); }
        @Override public int read() throws IOException { int c = super.read(); if (c >= 0) count(1); return c; }
        @Override public int read(byte[] b, int o, int l) throws IOException { int n = super.read(b, o, l); if (n > 0) count(n); return n; }
        private void count(int n) throws IOException { if ((left -= n) < 0) throw new IOException("El archivo es demasiado grande"); }
    }
}
