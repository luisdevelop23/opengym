package ch.duartesantos.opengym.bandspike;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import com.xiaomi.xms.wearable.Wearable;
import com.xiaomi.xms.wearable.auth.AuthApi;
import com.xiaomi.xms.wearable.auth.Permission;
import com.xiaomi.xms.wearable.message.MessageApi;
import com.xiaomi.xms.wearable.message.OnMessageReceivedListener;
import com.xiaomi.xms.wearable.node.Node;
import com.xiaomi.xms.wearable.node.NodeApi;
import java.util.List;

/** Everyday link with the mini app: phone - Mi Fitness - band. Keeps working with the screen off. */
public class LinkService extends Service {
    static final String CONNECT = "connect", PING = "ping", REST = "rest", NOTIFY = "notify", OPEN = "open", STOP = "stop";
    private static final String QUIET = "link", ALERT = "rest";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final OnMessageReceivedListener onMessage = (from, data) -> main.post(() -> received(data));
    private NodeApi nodes;
    private MessageApi messages;
    private AuthApi auth;
    private String node;

    static void send(Context c, String action) {
        c.startForegroundService(new Intent(c, LinkService.class).setAction(action));
    }

    @Override public void onCreate() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(QUIET, "Conexión con la banda", NotificationManager.IMPORTANCE_LOW));
        nm.createNotificationChannel(new NotificationChannel(ALERT, "Descanso terminado", NotificationManager.IMPORTANCE_HIGH));
        nodes = Wearable.getNodeApi(this);
        messages = Wearable.getMessageApi(this);
        auth = Wearable.getAuthApi(this);
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        Notification n = new Notification.Builder(this, QUIET).setSmallIcon(R.drawable.ic_band)
            .setContentTitle("Enlace con la banda activo").setOngoing(true).setContentIntent(open()).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(1, n);

        String action = intent == null || intent.getAction() == null ? CONNECT : intent.getAction();
        switch (action) {
            case PING: ping(); break;
            case REST: message("rest", Events.message("rest", "sec", 30)); break;
            case OPEN: launch(); break;
            case NOTIFY:
                Journal.add("Notificación en 30 s: bloquea el teléfono y mira la banda");
                main.postDelayed(this::notifyRest, 30_000);
                break;
            case STOP: disconnect(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); break;
            default: connect();
        }
        return START_NOT_STICKY;
    }

    private void connect() {
        Journal.add("Buscando la banda en Mi Fitness...");
        nodes.getConnectedNodes().addOnSuccessListener((List<Node> list) -> {
            if (list == null || list.isEmpty()) { Journal.add("FALLO: Mi Fitness no informa de ninguna banda conectada"); return; }
            node = list.get(0).id;
            Journal.add("Banda encontrada: " + list.get(0).name);
            auth.checkPermission(node, Permission.DEVICE_MANAGER).addOnSuccessListener(ok -> {
                if (Boolean.TRUE.equals(ok)) { listen(); return; }
                Journal.add("Pidiendo permiso en Mi Fitness: acéptalo si aparece");
                auth.requestPermission(node, Permission.DEVICE_MANAGER)
                    .addOnSuccessListener(p -> listen()).addOnFailureListener(e -> fail("permiso", e));
            }).addOnFailureListener(e -> fail("permiso", e));
        }).addOnFailureListener(e -> fail("buscar banda", e));
    }

    private void listen() {
        nodes.isWearAppInstalled(node)
            .addOnSuccessListener(yes -> Journal.add("Mini app instalada según Mi Fitness: " + (Boolean.TRUE.equals(yes) ? "sí" : "no")))
            .addOnFailureListener(e -> fail("comprobar mini app", e));
        // Mi Fitness silently drops listeners when it restarts, and rejects adding one twice.
        messages.removeListener(node).addOnSuccessListener(v -> register()).addOnFailureListener(e -> register());
    }

    private void register() {
        messages.addListener(node, onMessage).addOnSuccessListener(v -> { Journal.add("OK: escuchando a la banda"); ping(); })
            .addOnFailureListener(e -> fail("escuchar", e));
    }

    private void launch() {
        if (node == null) { Journal.add("Primero pulsa Conectar"); return; }
        nodes.launchWearApp(node, "/pages/index").addOnSuccessListener(v -> Journal.add("OK: orden de abrir enviada"))
            .addOnFailureListener(e -> fail("abrir mini app", e));
    }

    private void ping() { message("ping", Events.ping()); }

    private void message(String kind, byte[] data) {
        if (node == null) { Journal.add("Primero pulsa Conectar"); return; }
        messages.sendMessage(node, data).addOnFailureListener(e -> fail("enviar " + kind, e));
        if (!kind.equals("ack")) Journal.add("-> " + kind);
    }

    private void received(byte[] data) {
        byte[] reply = Events.handle(this, data);
        if (reply != null) message("ack", reply);
    }

    private void notifyRest() {
        getSystemService(NotificationManager.class).notify(2, new Notification.Builder(this, ALERT)
            .setSmallIcon(R.drawable.ic_band).setContentTitle("Descanso terminado").setContentText("Siguiente serie")
            .setAutoCancel(true).setContentIntent(open()).build());
        Journal.add("Notificación publicada. ¿Vibró la banda?");
    }

    private PendingIntent open() {
        return PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
    }

    private void fail(String what, Exception e) { Journal.add("FALLO (" + what + "): " + e.getMessage()); }

    private void disconnect() {
        if (node != null) messages.removeListener(node);
        node = null;
        Journal.add("Enlace detenido");
    }

    @Override public void onDestroy() { main.removeCallbacksAndMessages(null); }
    @Override public IBinder onBind(Intent i) { return null; }
}
