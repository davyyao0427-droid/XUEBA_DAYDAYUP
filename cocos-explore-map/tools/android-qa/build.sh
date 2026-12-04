#!/bin/bash
# Build a USB-only debug shell with the installed Android SDK and JDK, without Gradle.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
if [[ ! -x "${JAVA_HOME:-}/bin/javac" || -z "${JAVA_HOME:-}" ]]; then
    for jdk in "$HOME"/Library/Android/tools-downloads/jdk-17*/Contents/Home; do
        if [[ -x "$jdk/bin/javac" ]]; then export JAVA_HOME="$jdk"; break; fi
    done
fi
: "${JAVA_HOME:?Set JAVA_HOME to your local JDK 17}"
export PATH="$JAVA_HOME/bin:$PATH"
for tool in aapt2 d8 zipalign apksigner; do
    if [[ ! -x "$tools/$tool" ]]; then echo "Missing $tools/$tool" >&2; exit 1; fi
done
[[ -f "$platform" ]] || { echo "Missing $platform" >&2; exit 1; }

out="$root/build/android-qa"
mkdir -p "$out"
stage="$(mktemp -d "$out/stage.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/classes" "$stage/dex"

"$tools/aapt2" compile --dir "$here/res" -o "$stage/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$here/AndroidManifest.xml" "$stage/resources.zip" -o "$stage/shell.apk"
"$JAVA_HOME/bin/javac" -encoding UTF-8 --release 8 -classpath "$platform" -d "$stage/classes" "$here/ForestActivity.java"
"$JAVA_HOME/bin/jar" cf "$stage/classes.jar" -C "$stage/classes" .
"$tools/d8" --min-api 24 --lib "$platform" --output "$stage/dex" "$stage/classes.jar"
(cd "$stage/dex" && zip -q -0 "$stage/shell.apk" classes.dex)
"$tools/zipalign" -f 4 "$stage/shell.apk" "$stage/aligned.apk"

# This per-checkout key is only for the USB QA package. Keep it across rebuilds to update that package.
key="$out/usbqa-debug.p12"
if [[ ! -f "$key" ]]; then
    "$JAVA_HOME/bin/keytool" -genkeypair -storetype PKCS12 -keystore "$stage/new-key.p12" \
        -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 \
        -validity 3650 -dname 'CN=Forest USB QA, O=Local development, C=CN'
    chmod 600 "$stage/new-key.p12"
    # Concurrent builds use the first complete key.
    ln "$stage/new-key.p12" "$key" 2>/dev/null || test -f "$key"
fi
"$tools/apksigner" sign --ks "$key" --ks-pass pass:android --ks-key-alias androiddebugkey \
    --v4-signing-enabled false --out "$stage/signed.apk" "$stage/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$stage/signed.apk"
mv "$stage/signed.apk" "$out/forest-usbqa.apk"
echo "$out/forest-usbqa.apk"
