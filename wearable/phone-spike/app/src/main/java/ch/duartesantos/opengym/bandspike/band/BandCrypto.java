package ch.duartesantos.opengym.bandspike.band;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Session crypto of the band's "miwear-auth" handshake. */
final class BandCrypto {
    private BandCrypto() {}

    static final class Keys {
        final byte[] bandToPhone, phoneToBand, phoneNonce4;
        Keys(byte[] okm) {
            bandToPhone = Arrays.copyOfRange(okm, 0, 16);
            phoneToBand = Arrays.copyOfRange(okm, 16, 32);
            phoneNonce4 = Arrays.copyOfRange(okm, 36, 40);
        }
    }

    static byte[] hmac(byte[] key, byte[]... data) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        for (byte[] d : data) mac.update(d);
        return mac.doFinal();
    }

    /** HKDF-SHA256 with salt = phoneNonce || bandNonce, 64 bytes out. */
    static byte[] hkdf64(byte[] authKey, byte[] phoneNonce, byte[] bandNonce) throws GeneralSecurityException {
        byte[] prk = hmac(Wire.concat(phoneNonce, bandNonce), authKey);
        byte[] info = "miwear-auth".getBytes(StandardCharsets.US_ASCII);
        byte[] t1 = hmac(prk, info, new byte[]{1});
        byte[] t2 = hmac(prk, t1, info, new byte[]{2});
        return Wire.concat(t1, t2);
    }

    /** The band reuses the key as the IV and restarts the counter for every packet. */
    static byte[] ctr(byte[] key, byte[] data) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/CTR/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(key));
        return c.doFinal(data);
    }

    /** AES-128-CCM, 12-byte nonce, no associated data, 4-byte tag appended (RFC 3610). */
    static byte[] ccm(byte[] key, byte[] nonce12, byte[] plain) throws GeneralSecurityException {
        Cipher aes = Cipher.getInstance("AES/ECB/NoPadding");
        aes.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"));

        // CBC-MAC. flags: M'=(4-2)/2=1 -> 0x08, L'=(3-1)=2
        byte[] x = aes.doFinal(block(0x0A, nonce12, plain.length));
        for (int off = 0; off < plain.length; off += 16) {
            for (int i = 0; i < 16 && off + i < plain.length; i++) x[i] ^= plain[off + i];
            x = aes.doFinal(x);
        }

        byte[] out = new byte[plain.length + 4];
        for (int off = 0, n = 1; off < plain.length; off += 16, n++) {
            byte[] s = aes.doFinal(block(0x02, nonce12, n));
            for (int i = 0; i < 16 && off + i < plain.length; i++) out[off + i] = (byte) (plain[off + i] ^ s[i]);
        }
        byte[] s0 = aes.doFinal(block(0x02, nonce12, 0));
        for (int i = 0; i < 4; i++) out[plain.length + i] = (byte) (x[i] ^ s0[i]);
        return out;
    }

    private static byte[] block(int flags, byte[] nonce12, int n) {
        byte[] b = new byte[16];
        b[0] = (byte) flags;
        System.arraycopy(nonce12, 0, b, 1, 12);
        b[13] = (byte) (n >>> 16);
        b[14] = (byte) (n >>> 8);
        b[15] = (byte) n;
        return b;
    }

    /** CRC-16/ARC. */
    static int crc16(byte[] d, int off, int len) {
        int crc = 0;
        for (int i = off; i < off + len; i++) {
            crc ^= d[i] & 0xFF;
            for (int b = 0; b < 8; b++) crc = (crc & 1) != 0 ? (crc >>> 1) ^ 0xA001 : crc >>> 1;
        }
        return crc;
    }
}
