package ch.duartesantos.opengym;

import android.os.Bundle;
import ch.duartesantos.opengym.band.BandPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BandPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
