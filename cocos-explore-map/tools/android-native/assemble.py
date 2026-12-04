#!/usr/bin/env python3
"""Build the exported standalone arm64 debug APK with the published Android toolchain."""
from pathlib import Path
import os
import re
import subprocess
import sys

root = Path(__file__).resolve().parents[2]
build = root / "build/android"
project = build / "proj"
native = root / "native/engine/android"
sdk = Path(os.environ["ANDROID_HOME"]).resolve()
ndk = Path(os.environ["NDK_ROOT"]).resolve()
cmake = Path(os.environ["CMAKE_HOME"]).resolve()
if not (project / "settings.gradle").is_file():
    sys.exit("Run export.py first.")

def properties_text(value):
    # Gradle's Java Properties reader requires escaped Unicode, including local SDK paths.
    output = []
    for char in value:
        if char.isascii():
            output.append(char)
        else:
            units = char.encode("utf-16-be")
            for i in range(0, len(units), 2):
                output.append("\\u" + units[i:i+2].hex())
    return "".join(output)


(project / "local.properties").write_text(properties_text(
    f"sdk.dir={sdk.as_posix()}\nndk.dir={ndk.as_posix()}\ncmake.dir={cmake.as_posix()}\n"
))
properties = project / "gradle.properties"
properties.write_text(properties_text(properties.read_text()))
# The 3.8.8 export targets API 36 by default. Use the client's tested SDK 35 and AGP pair.
for file in [project / "build.gradle", native / "build.gradle"]:
    file.write_text(re.sub(r"com.android.tools.build:gradle:[0-9.]+",
                           "com.android.tools.build:gradle:8.9.2", file.read_text()))
app = native / "app/build.gradle"
source = app.read_text()
marker = "// F06 standalone native debug build"
if marker not in source:
    app.write_text(source + "\n" + marker + """
android.buildTypes.debug.externalNativeBuild.cmake {
    arguments "-DCMAKE_CXX_FLAGS_DEBUG=-O1 -g0", "-DCMAKE_C_FLAGS_DEBUG=-O1 -g0",
              "-DCMAKE_JOB_POOL_COMPILE=forest_compile", "-DCMAKE_JOB_POOLS=forest_compile=4"
}
""")
gradle = os.environ.get("GRADLE_BIN", "gradle")
args = [gradle, "--console=plain", "--max-workers=4",
        "-Pandroid.overridePathCheck=true", "-PPROP_COMPILE_SDK_VERSION=35",
        "-PPROP_TARGET_SDK_VERSION=35", "-PPROP_MIN_SDK_VERSION=26",
        "-PPROP_BUILD_TOOLS_VERSION=35.0.0", "-Dorg.gradle.jvmargs=-Xmx1536m",
        ":XuebaForest:assembleDebug"]
if os.environ.get("GRADLE_OFFLINE") == "1":
    args.insert(1, "--offline")
log = root / "build/f06-gradle.log"
env = dict(os.environ, PATH=str(Path(os.environ["JAVA_HOME"]) / "bin") + os.pathsep + os.environ["PATH"])
print("Gradle log:", log, flush=True)
with log.open("w") as stream:
    code = subprocess.run(args, cwd=project, env=env, stdout=stream, stderr=subprocess.STDOUT).returncode
if code:
    sys.exit(f"Gradle failed ({code}). See {log}")
apk, = (project / "build/XuebaForest/outputs/apk/debug").glob("*.apk")
print(f"{apk} ({apk.stat().st_size} bytes)")
