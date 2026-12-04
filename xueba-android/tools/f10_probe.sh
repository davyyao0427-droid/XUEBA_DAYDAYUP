#!/usr/bin/env bash
# Add the existing QA scene observer to a separate copy of the installable debug APK.
set -euo pipefail
[[ $# -eq 2 ]] || { echo "usage: f10_probe.sh NORMAL-DEBUG.apk NEW-TEST-ONLY.apk" >&2; exit 2; }
app_root="$(cd "$(dirname "$0")/.." && pwd)"
source_apk="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
test_apk="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
[[ -f "$source_apk" && ! -e "$test_apk" ]] || { echo "Use a source APK and a new output path." >&2; exit 2; }
forest="${F10_FOREST_DIR:-$app_root/../cocos-explore-map}"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}/build-tools/35.0.0"
key="${F10_DEBUG_KEYSTORE:-$HOME/.android/debug.keystore}"
if [[ -z "${JAVA_HOME:-}" && -d "$HOME/Library/Android/tools-downloads/jdk-17.0.21+9/Contents/Home" ]]; then
    export JAVA_HOME="$HOME/Library/Android/tools-downloads/jdk-17.0.21+9/Contents/Home"
fi
work="$(mktemp -d -t f10-apk)"
trap 'rm -rf -- "$work"' EXIT
cd "$work"
"$sdk/aapt" dump badging "$source_apk" > package.txt
grep -q '^application-debuggable' package.txt
"$sdk/apksigner" verify --print-certs "$source_apk" > original-cert.txt
cp "$source_apk" base.apk
mkdir assets
unzip -p base.apk assets/main.js > assets/main.js
cp "$forest/tools/android-native/f08_observe.js" assets/
python3 - <<'PY'
from pathlib import Path
main = Path("assets/main.js")
source = main.read_text()
entry = "return application.start();"
if source.count(entry) != 1:
    raise SystemExit("Missing expected Creator startup entry")
main.write_text(source.replace(entry, "return application.start().then(() => require('f08_observe.js'));"))
PY
zip -qd base.apk assets/main.js
zip -q base.apk assets/main.js assets/f08_observe.js
"$sdk/zipalign" -P 16 4 base.apk probe.apk
if [[ -z "${F10_DEBUG_STORE_PASS:-}" ]]; then
    read -rs -p 'Android debug keystore password: ' F10_DEBUG_STORE_PASS
    echo
    export F10_DEBUG_STORE_PASS
fi
"$sdk/apksigner" sign --v4-signing-enabled false --ks "$key" --ks-pass env:F10_DEBUG_STORE_PASS probe.apk
"$sdk/apksigner" verify --print-certs probe.apk > probe-cert.txt
diff <(grep 'certificate SHA-256 digest' original-cert.txt) <(grep 'certificate SHA-256 digest' probe-cert.txt)
mv probe.apk "$test_apk"
echo "F10 observer ready at $test_apk"
