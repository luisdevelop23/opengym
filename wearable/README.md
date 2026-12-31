# openGym en la muñeca (Xiaomi Smart Band 11)

El entrenamiento que empiezas en el teléfono se abre en la banda, y desde ella se registran series, se edita peso, repeticiones y descanso, se aplaza, se deshace, se pausa y se finaliza. Solo Android.

- `band/`: la mini app de la banda (Vela JS). Usa las mismas reglas que la app: `src/common/session.js` es una copia de `frontend/src/lib/session.js` que hace `npm run shared` y que las pruebas comparan.
- `../frontend/android/…/opengym/band/`: Bluetooth, clave y servicio durante el entrenamiento.
- `../frontend/src/lib/band.js` (mensajes) y `band-link.js` (unión con la app).
- `build-opengym.sh`: genera el APK firmado. `signing/`: claves, solo en tu equipo.
- `band-spike/` y `phone-spike/`: el banco de pruebas de la fase 0, más abajo.

## Compilar

Hace falta Node, `openssl`, Java 21 y el SDK de Android. La mini app y el APK **deben llevar la misma firma**; sin `band.rpk` el APK sale igual, pero sin la sección Mi Band.

```sh
node band-spike/scripts/make-keys.mjs opengym   # solo la primera vez; guarda copia de signing/
cd band && npm ci && npm test && npm run build  # deja band.rpk dentro de la app Android
node scripts/preview.mjs                        # build/preview.html: todas las pantallas, sin banda
cd ../../frontend && npm run build:mobile && bash ../wearable/build-opengym.sh
```

## Cómo se hablan

La banda tiene un solo canal Bluetooth y Mi Fitness lo necesita, así que el teléfono se conecta unos segundos cada vez y lo suelta. La banda guarda cada toque hasta que openGym confirma que lo tiene; el teléfono descarta los repetidos. Como la mini app se detiene al apagarse la pantalla, el aviso de fin de descanso lo manda el teléfono, con un identificador para que no vibre dos veces. Si el teléfono no está cerca, la banda sigue registrando, pero solo avisa del descanso con la pantalla encendida.

La clave de la banda sale del registro de Mi Fitness, se cifra con el almacén de claves de Android y no entra en las copias de seguridad ni en la mini app.

## Comprobado en la banda (31-12-2026, `q66gl`)

- Instalar y actualizar desde openGym, registrar series, aplazar, pausar y salir: funcionan.
- Fin de descanso con la pantalla del teléfono apagada: la banda lo confirma 0,47 s después.
- Sin comprobar: un entrenamiento largo con el teléfono bloqueado todo el rato.

## Trampas

- **`"type": "module"` en `band/package.json`** hace que el compilador genere una página que no arranca: pantalla negra. `npm run build` ejecuta la página ya compilada para detectarlo.
- **Añadir `system.brightness`** (versión 5) dejó la mini app sin abrir; al quitarlo volvió. No se investigó más. Prueba cada módulo nuevo del sistema con una banda antes de contar con él.
- **La banda puede descartar un paquete enviado a trozos** entre varias conexiones, o rechazar el siguiente (1) mientras instala el anterior. `BandInstaller` espera y repite. En el informe de instalación, el primer número es 0 si salió bien y 1 si no.
- **`PluginCall.getDouble` y `getInt` devuelven el valor por defecto con una hora en milisegundos**, porque llega como `Long`. Usa `BandPace.ms`.
- La pantalla es una píldora: nada pequeño cerca de las esquinas.

Para seguir una sesión: `adb logcat -s openGymBand` (sin claves ni contenido de los mensajes).

---

# Fase 0: banco de pruebas

Sirvió para decidir si la vía elegida funciona en una banda real. No toca la app openGym ni sus datos: es otra app, con otro nombre de paquete.

- `band-spike/`: mini app de la banda (Vela JS, `.rpk`).
- `phone-spike/`: app Android que instala la mini app y habla con ella.
- `signing/`: clave de prueba compartida por ambas. Se genera en tu equipo y no se sube.

## Compilar

Hace falta Node, `openssl`, Android Studio (con la plataforma 37) y el SDK de Xiaomi:
descarga `https://cdn.cnbj3-fusion.fds.api.mi-img.com/quickapp-vela/interconnect_dev_test_demo.zip`
y copia `libs/xms-wearable-lib_1.4_release.aar` en `phone-spike/app/libs/`
(SHA-256 `9c40fd1c5409bb948523d503af71e2978ae522c35636afe7d64f474c0f6bc195`).

```sh
cd band-spike
npm ci
node scripts/make-keys.mjs   # solo la primera vez
npm test
npm run build                # deja el .rpk dentro de la app Android
cd ../phone-spike
./gradlew testDebugUnitTest assembleDebug
```

Si Gradle falla con «Unable to establish loopback connection», define antes
`JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=<carpeta fuera de TEMP>`.

Al instalar por USB en un teléfono Xiaomi hay que activar «Instalar vía USB» en Opciones de desarrollador y aceptar el aviso en pantalla.

## Probar en la banda

1. En **Mi Fitness**: Perfil → Acerca de → toca el logo varias veces hasta que exporte el registro.
2. En **openGym Band prueba**: Permisos → Elegir registro de Mi Fitness.
3. Abrir ajustes de Mi Fitness → **Forzar detención** → vuelve y pulsa **Instalar mini app**.
4. Abre Mi Fitness, espera a que la banda conecte y pulsa **Conectar**.

El registro contiene la clave Bluetooth de la banda: no lo compartas y bórralo al terminar. La app solo guarda la clave en memoria.

| # | Prueba | Correcto si | Resultado |
|---|---|---|---|
| 1 | Instalar | «openGym prueba» aparece en la banda | OK, 31-12-2026 |
| 2 | Conectar e ida y vuelta | sale «OK: ida y vuelta en … ms» | FALLA por la vía de Mi Fitness (ver abajo) |
| 3 | «+1 serie» en la banda | llega un `tap` por toque, sin repetidos | OK por conexión breve |
| 4 | Teléfono bloqueado 2 min y «+1 serie» | llega con «PANTALLA APAGADA» | OK con la pantalla apagada; falta probar 2 min |
| 5 | Bluetooth apagado, 3 toques, Bluetooth encendido | llegan los 3, una vez cada uno | NO PROBADO |
| 6 | Descanso 30 s con la banda encendida | vibra; `rest_done` casi sin retraso | NO PROBADO |
| 7 | Descanso 30 s sin la mini app en pantalla | ¿vibra?, ¿cuánto retraso? | FALLA: 546 s tarde |
| 8 | Notificación en 30 s, teléfono bloqueado | la banda vibra | NO PROBADO: Mi Fitness la descartó porque la app no estaba activada en su lista de notificaciones |
| 9 | Cerrar y abrir la mini app | conserva el contador | OK |
| 10 | Salir: botón y deslizar a la derecha | vuelve a la banda | OK |

Anota modelo, región y firmware de la banda, versión de Mi Fitness y modelo de teléfono.

## Lo que se sabe

Probado con Band 11 `miwear.watch.q66gl` y Mi Fitness 3.60.0i en Android 16 (HyperOS).

- **Mensajes por Mi Fitness: no disponibles en este modelo.** Su catálogo no declara `thirdparty_app` ni `third_party_no_market` para `q66gl` (sí para `q66glu` y `q66glt`). Sin eso, `getConnectedNodes` devuelve una lista vacía aunque la banda esté conectada, y los mensajes que llegan de la banda se descartan.
- **El canal Bluetooth de la banda es único y está ocupado** por `com.xiaomi.mi_connect_service`. Conectar falla pero lo expulsa; vuelve unos 2 s después y nos expulsa a nosotros. Las sesiones directas duraron entre 2 y 4 s, suficiente para autenticar (~0,6 s) e intercambiar datos.
- **Conexiones breves directas: funcionan** (`BandSync`). Con 15 eventos en cola y dos cortes por el medio llegaron los 15, sin contar ninguno dos veces y con la pantalla del teléfono apagada. Sin nada pendiente, una ronda dura unos 2 s, de los que 0,9 s son la espera final.
- **La mini app no cuenta el tiempo cuando no está en pantalla:** un descanso de 30 s avisó 546 s tarde, al volver a abrirla. El fin del descanso tiene que avisarlo el teléfono.
- **Vibrar por orden del teléfono: funciona** (`cmd syncbuzz`, confirmado por la persona que lleva la banda). También con la pantalla de la banda apagada: dos órdenes, dos vibraciones. Falta probarlo tras varios minutos y con la mini app cerrada con «Salir».
- **Una orden sin acuse puede repetirse:** si la conexión se corta tras enviarla, `BandSync` la envía otra vez. El aviso de fin de descanso necesita un id que la banda recuerde.
- La mini app funciona sin teléfono y conserva su cola.

## Volver atrás

Quita «openGym prueba» desde la lista de apps de la banda o de Mi Fitness, y desinstala la app Android. Si la banda no vuelve a conectar, ábrela en Mi Fitness y vincúlala de nuevo.
