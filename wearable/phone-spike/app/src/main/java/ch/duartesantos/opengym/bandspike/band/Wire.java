package ch.duartesantos.opengym.bandspike.band;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;

/** The small part of the protobuf wire format the band protocol needs. */
final class Wire {
    private Wire() {}

    static byte[] concat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] p : parts) out.write(p, 0, p.length);
        return out.toByteArray();
    }

    static byte[] num(int field, long value) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        varint(out, (long) field << 3);
        varint(out, value);
        return out.toByteArray();
    }

    static byte[] bytes(int field, byte[] value) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        varint(out, ((long) field << 3) | 2);
        varint(out, value.length);
        out.write(value, 0, value.length);
        return out.toByteArray();
    }

    private static void varint(ByteArrayOutputStream out, long v) {
        while ((v & ~0x7FL) != 0) {
            out.write((int) ((v & 0x7F) | 0x80));
            v >>>= 7;
        }
        out.write((int) v);
    }

    /** One decoded field: `data` for length-delimited fields, `value` for varints. */
    static final class Field {
        final int number;
        final long value;
        final byte[] data;
        Field(int number, long value, byte[] data) { this.number = number; this.value = value; this.data = data; }
    }

    /** Throws IllegalArgumentException on anything truncated or malformed. */
    static List<Field> parse(byte[] msg) {
        List<Field> out = new ArrayList<>();
        int[] pos = {0};
        while (pos[0] < msg.length) {
            long tag = readVarint(msg, pos);
            int number = (int) (tag >>> 3);
            switch ((int) (tag & 7)) {
                case 0: out.add(new Field(number, readVarint(msg, pos), null)); break;
                case 1: skip(msg, pos, 8); break;
                case 2: {
                    long len = readVarint(msg, pos);
                    int from = pos[0];
                    skip(msg, pos, len);
                    byte[] data = new byte[(int) len];
                    System.arraycopy(msg, from, data, 0, data.length);
                    out.add(new Field(number, 0, data));
                    break;
                }
                case 5: skip(msg, pos, 4); break;
                default: throw new IllegalArgumentException("bad wire type");
            }
        }
        return out;
    }

    private static void skip(byte[] msg, int[] pos, long n) {
        if (n < 0 || n > msg.length - pos[0]) throw new IllegalArgumentException("truncated field");
        pos[0] += (int) n;
    }

    private static long readVarint(byte[] msg, int[] pos) {
        long result = 0;
        for (int shift = 0; shift < 64; shift += 7) {
            if (pos[0] >= msg.length) throw new IllegalArgumentException("truncated varint");
            int b = msg[pos[0]++] & 0xFF;
            result |= (long) (b & 0x7F) << shift;
            if ((b & 0x80) == 0) return result;
        }
        throw new IllegalArgumentException("varint too long");
    }

    static byte[] getBytes(byte[] msg, int field) {
        for (Field f : parse(msg)) if (f.number == field && f.data != null) return f.data;
        return null;
    }

    static long getNum(byte[] msg, int field, long fallback) {
        for (Field f : parse(msg)) if (f.number == field && f.data == null) return f.value;
        return fallback;
    }
}
