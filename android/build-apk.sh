#!/usr/bin/env bash
# Builds the debug APK with the Android SDK tools only (aapt2 + javac + d8 + apksigner).
# Use this when Gradle cannot download its plugins (slow or unstable network).
# Run it inside the Ubuntu container:  adev bash android/build-apk.sh
set -euo pipefail

SDK=${ANDROID_HOME:-/root/android-sdk}
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

# On the phone the SDK lives inside the Ubuntu container. If this script is run from the
# host and the SDK is not visible, re-run it through adev automatically.
if [ ! -d "$SDK" ] && command -v adev >/dev/null 2>&1; then
  echo "==> Android SDK not visible here; re-running inside the Android container (adev)"
  exec adev bash "$ROOT/$(basename "$0")"
fi

# Build tools: 36.0.0 is what this device has installed; fall back to the newest one.
BT=${BT:-$SDK/build-tools/36.0.0}
if [ ! -d "$BT" ]; then
  BT=$(ls -d "$SDK"/build-tools/*/ 2>/dev/null | sort -V | tail -1)
  BT=${BT%/}
fi
PLATFORM=${PLATFORM:-$SDK/platforms/android-37/android.jar}
if [ ! -f "$PLATFORM" ]; then
  for p in "$SDK"/platforms/android-37.0/android.jar "$SDK"/platforms/android-*/android.jar; do
    if [ -f "$p" ]; then PLATFORM=$p; break; fi
  done
fi

DIST=${DIST:-$ROOT/../site}
WWW=app/src/main/assets/www
OUT=app/build/outputs/apk/debug
APP_ID=com.gabrielrodriguezgonzalez.ensyestudiosp32
APP_LABEL="Ensy estudio Sp32 G.R.G"
VERSION_CODE=3
VERSION_NAME=1.2.0
MIN_SDK=24
TARGET_SDK=37

[ -f "$BT/aapt2" ] || { echo "aapt2 not found in $BT" >&2; exit 1; }
[ -f "$PLATFORM" ] || { echo "android.jar not found at $PLATFORM" >&2; exit 1; }
[ -f "$DIST/index.html" ] || { echo "Site not found at $DIST (expected index.html)" >&2; exit 1; }

echo "==> Building $APP_LABEL ($APP_ID $VERSION_NAME, versionCode $VERSION_CODE)"
echo "==> Copying site from $DIST into the APK assets"
rm -rf "$WWW"
mkdir -p "$WWW"
cp -a "$DIST"/. "$WWW"/
# The WebView does not need source maps, and they only add weight to the APK.
find "$WWW" -name '*.map' -delete
# site/apk holds the published APK itself; never embed a copy inside the APK.
rm -rf "$WWW/apk"

echo "==> Compiling resources"
rm -rf build
mkdir -p build/gen build/classes build/dex "$OUT"
"$BT/aapt2" compile --dir app/src/main/res -o build/res.zip
"$BT/aapt2" link \
  -o build/base.apk \
  -I "$PLATFORM" \
  --manifest app/src/main/AndroidManifest.xml \
  -R build/res.zip \
  -A app/src/main/assets \
  --java build/gen \
  --auto-add-overlay \
  --min-sdk-version "$MIN_SDK" \
  --target-sdk-version "$TARGET_SDK" \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME"

echo "==> Compiling Java"
javac -source 17 -target 17 -Xlint:-options \
  -cp "$PLATFORM" \
  -d build/classes \
  $(find app/src/main/java build/gen -name '*.java')

echo "==> Dexing"
"$BT/d8" --lib "$PLATFORM" --min-api "$MIN_SDK" --output build/dex \
  $(find build/classes -name '*.class')
(cd build/dex && zip -q -j ../base.apk classes.dex)

echo "==> Aligning and signing"
# The SDK's zipalign is an x86-64 binary and this phone is arm64, so it may not run here.
# aapt2 already aligns resources.arsc and we ship no .so files; the APK installs without it.
UNALIGNED=build/base.apk
if "$BT/zipalign" -f -p 4 build/base.apk build/aligned.apk 2>/dev/null; then
  UNALIGNED=build/aligned.apk
else
  echo "    zipalign not runnable on this CPU, signing the aapt2 output directly"
fi

KEY="$ROOT/debug.keystore"
if [ ! -f "$KEY" ]; then
  keytool -genkeypair -keystore "$KEY" -storepass android -keypass android \
    -alias androiddebugkey -dname "CN=Android Debug,O=Android,C=US" \
    -keyalg RSA -keysize 2048 -validity 10000 >/dev/null 2>&1
fi

"$BT/apksigner" sign \
  --ks "$KEY" --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey \
  --out "$OUT/app-debug.apk" "$UNALIGNED"
"$BT/apksigner" verify --print-certs "$OUT/app-debug.apk" | head -3

echo "==> APK: $ROOT/$OUT/app-debug.apk"
ls -lh "$OUT/app-debug.apk"
echo "Application id: $APP_ID"
echo "Label:          $APP_LABEL"
echo "Version:        $VERSION_NAME ($VERSION_CODE)"
echo "SDK:            min $MIN_SDK / target $TARGET_SDK"
