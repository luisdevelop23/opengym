#!/usr/bin/env bash
# Builds openGym's release APK signed with the local key in signing/, without touching the
# Android project. Keep that key: Android only accepts updates signed with the same one.
# Needs JAVA_HOME (Java 21) and ANDROID_HOME. Run `npm run build:mobile` in frontend/ first.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
android="$here/../frontend/android"
[ -f "$here/signing/opengym.p12" ] || { echo "Falta la clave: node band-spike/scripts/make-keys.mjs opengym"; exit 1; }
[ -f "$android/app/src/main/assets/public/index.html" ] || { echo "Falta el build web: npm run build:mobile"; exit 1; }

(cd "$android" && bash ./gradlew --console=plain assembleRelease)

tools="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
out="$android/app/build/outputs/apk/release"
export KS_PASS="$(sed -n 's/^password=//p' "$here/signing/opengym-keystore.properties" | tr -d '\r\n')"
"$tools/zipalign" -f -p 4 "$out/app-release-unsigned.apk" "$out/openGym-aligned.apk"
"$JAVA_HOME/bin/java" -jar "$tools/lib/apksigner.jar" sign --ks "$here/signing/opengym.p12" --ks-type PKCS12 \
  --ks-key-alias opengym --ks-pass env:KS_PASS --out "$out/openGym.apk" "$out/openGym-aligned.apk"
"$JAVA_HOME/bin/java" -jar "$tools/lib/apksigner.jar" verify --print-certs "$out/openGym.apk" | grep SHA-256
echo "OK $out/openGym.apk"
