package ch.duartesantos.opengym.band;

import java.io.IOException;

/** A failure the app can explain to the user. The code is what the screens translate. */
public final class BandException extends IOException {
    /** busy: the channel could not be kept. key: no stored key fits. refused: the band said no. missing: no mini app on it. */
    public final String code;
    BandException(String code, String message) { this(code, message, null); }
    BandException(String code, String message, Throwable cause) { super(message, cause); this.code = code; }
}
