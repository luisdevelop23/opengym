package ch.duartesantos.opengym.band;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.CipherInputStream;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The band's key, encrypted with a key that never leaves the phone's keystore, in a folder Android
 * leaves out of backups. It is not part of openGym's own data, so exports do not carry it.
 */
final class BandStore {
    private static final String ALIAS = "opengym-band", FILE = "band.bin";
    private final Context context;
    BandStore(Context c) { context = c.getApplicationContext(); }

    private File file() { return new File(context.getNoBackupFilesDir(), FILE); }
    boolean hasKeys() { return file().exists(); }

    void save(List<byte[]> keys) throws IOException {
        ByteArrayOutputStream plain = new ByteArrayOutputStream();
        DataOutputStream d = new DataOutputStream(plain);
        d.writeByte(keys.size());
        for (byte[] k : keys) { d.writeByte(k.length); d.write(k); }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, secret(true));
            byte[] sealed = c.doFinal(plain.toByteArray());
            File tmp = new File(context.getNoBackupFilesDir(), FILE + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(c.getIV().length);
                out.write(c.getIV());
                out.write(sealed);
                out.getFD().sync();
            }
            if (!tmp.renameTo(file())) throw new IOException("Could not store the key");
        } catch (GeneralSecurityException e) {
            throw new IOException("Could not encrypt the key", e);
        }
    }

    List<byte[]> keys() throws IOException {
        if (!hasKeys()) return Collections.emptyList();
        try (FileInputStream in = new FileInputStream(file())) {
            byte[] iv = new byte[in.read()];
            new DataInputStream(in).readFully(iv);
            SecretKey k = secret(false);
            if (k == null) throw new BandException("key", "The phone no longer has the key that protects it");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, iv));
            DataInputStream d = new DataInputStream(new CipherInputStream(in, c));
            List<byte[]> out = new ArrayList<>();
            for (int n = d.readUnsignedByte(); n > 0; n--) { byte[] b = new byte[d.readUnsignedByte()]; d.readFully(b); out.add(b); }
            return out;
        } catch (GeneralSecurityException | RuntimeException e) {
            throw new BandException("key", "The stored key cannot be read", e);
        }
    }

    void forget() throws IOException {
        if (file().exists() && !file().delete()) throw new IOException("Could not delete the key");
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            ks.deleteEntry(ALIAS);
        } catch (GeneralSecurityException e) { /* useless without the file */ }
    }

    private static SecretKey secret(boolean create) throws GeneralSecurityException, IOException {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey k = (SecretKey) ks.getKey(ALIAS, null);
        if (k != null || !create) return k;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return g.generateKey();
    }
}
