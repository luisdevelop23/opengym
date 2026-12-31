package ch.duartesantos.opengym.band;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** What the page can ask of the wristband. See frontend/src/lib/band-link.js for the other side. */
@CapacitorPlugin(name = "Band", permissions = {
    @Permission(alias = "bluetooth", strings = {Manifest.permission.BLUETOOTH_CONNECT}),
    @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS}),
})
public final class BandPlugin extends Plugin implements BandService.Page {
    private final ExecutorService jobs = Executors.newSingleThreadExecutor();
    private final AtomicInteger ids = new AtomicInteger();
    private final ConcurrentHashMap<Integer, LinkedBlockingQueue<BandTalk.Reply>> asked = new ConcurrentHashMap<>();

    @Override public void load() { BandService.page = this; }
    @Override protected void handleOnDestroy() {
        if (BandService.page == this) { BandService.page = null; BandService.end(getContext()); }
        jobs.shutdownNow();
    }

    @PluginMethod public void status(PluginCall call) {
        jobs.execute(() -> {
            Bands.MiniApp app = Bands.bundled(getContext());
            JSObject o = new JSObject();
            o.put("bundled", app == null ? 0 : app.version);
            o.put("allowed", Bands.allowed(getContext()));
            o.put("bluetooth", Bands.bluetoothOn(getContext()));
            o.put("paired", !Bands.paired(getContext()).isEmpty());
            o.put("key", new BandStore(getContext()).hasKeys());
            call.resolve(o);
        });
    }

    /** Asks for Bluetooth, and for the notification that shows while the band is in use. */
    @PluginMethod public void allow(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31 || (Bands.allowed(getContext()) && Build.VERSION.SDK_INT < 33)) allowed(call);
        else if (Build.VERSION.SDK_INT < 33) requestPermissionForAlias("bluetooth", call, "allowed");
        else requestPermissionForAliases(new String[]{"bluetooth", "notifications"}, call, "allowed");
    }
    @PermissionCallback private void allowed(PluginCall call) { call.resolve(new JSObject().put("ok", Bands.allowed(getContext()))); }

    /** Lets you choose the Mi Fitness log and keeps only the band key found in it. */
    @PluginMethod public void importLog(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        try { startActivityForResult(call, i, "picked"); } catch (RuntimeException e) { call.reject("No file picker", "nopicker"); }
    }
    @ActivityCallback private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (uri == null) { call.reject("Cancelled", "cancelled"); return; }
        jobs.execute(() -> {
            try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                if (in == null) throw new IOException("Unreadable");
                List<byte[]> keys = MiFitnessLog.keys(in);
                if (keys.isEmpty()) { call.reject("No key in that file", "nokey"); return; }
                new BandStore(getContext()).save(keys.size() > 20 ? keys.subList(0, 20) : keys);
                call.resolve();
            } catch (IOException | RuntimeException e) {
                call.reject("Could not read the file", "unreadable");
            }
        });
    }

    @PluginMethod public void install(PluginCall call) {
        jobs.execute(() -> {
            try {
                int v = Bands.install(getContext(), p -> notifyListeners("progress", new JSObject().put("percent", p)));
                call.resolve(new JSObject().put("version", v));
            } catch (IOException | RuntimeException e) {
                Bands.log("Install failed: " + e.getMessage());
                call.reject("Install failed", e instanceof BandException ? ((BandException) e).code : "busy");
            }
        });
    }

    @PluginMethod public void forget(PluginCall call) {
        BandService.end(getContext());
        jobs.execute(() -> {
            try { new BandStore(getContext()).forget(); call.resolve(); } catch (IOException e) { call.reject("Could not delete the key"); }
        });
    }

    @PluginMethod public void begin(PluginCall call) {
        if (!Bands.allowed(getContext())) { call.reject("No Bluetooth permission", "permission"); return; }
        try {
            BandService.begin(getContext(), call.getString("title"), call.getString("text"));
            call.resolve();
        } catch (RuntimeException e) { call.reject("Not from the background", "background"); }
    }

    /** { hello, every, over?, overAt?, soon?, open? } — see BandPace. */
    @PluginMethod public void plan(PluginCall call) {
        String hello = call.getString("hello");
        if (hello == null) { call.reject("hello?"); return; }
        // Not call.getDouble: a time in milliseconds arrives as a Long, and that one answers with the default.
        BandService.plan(hello, BandPace.ms(call.getData().opt("every"), 60_000), call.getString("over"), BandPace.ms(call.getData().opt("overAt"), 0),
            Boolean.TRUE.equals(call.getBoolean("soon", false)), Boolean.TRUE.equals(call.getBoolean("open", false)));
        call.resolve();
    }

    @PluginMethod public void end(PluginCall call) { BandService.end(getContext()); call.resolve(); }

    /** The page's answer to a "message" event: { id, text?, done } */
    @PluginMethod public void reply(PluginCall call) {
        LinkedBlockingQueue<BandTalk.Reply> q = asked.get(call.getInt("id", -1));
        if (q != null) q.add(new BandTalk.Reply(call.getString("text"), Boolean.TRUE.equals(call.getBoolean("done", true))));
        call.resolve();
    }

    @Override public BandTalk.Reply heard(String text) throws IOException {
        int id = ids.incrementAndGet();
        LinkedBlockingQueue<BandTalk.Reply> q = new LinkedBlockingQueue<>();
        asked.put(id, q);
        try {
            notifyListeners("message", new JSObject().put("id", id).put("text", text));
            BandTalk.Reply r = q.poll(4, TimeUnit.SECONDS);
            if (r == null) Bands.log("The page did not answer");
            return r == null ? new BandTalk.Reply(null, true) : r;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Cancelled", e);
        } finally { asked.remove(id); }
    }
    @Override public void link(boolean ok, String code) { notifyListeners("link", new JSObject().put("ok", ok).put("code", code)); }
}
