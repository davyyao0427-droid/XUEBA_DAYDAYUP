#!/usr/bin/env python3
"""Export the Explore scene using the installed Creator 3.8.8 CLI."""
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[2]
editor = Path(os.environ["COCOS_CREATOR"]).resolve()
if sys.platform == "darwin":
    with (editor.parents[1] / "Info.plist").open("rb") as stream:
        if plistlib.load(stream)["CFBundleShortVersionString"] != "3.8.8":
            sys.exit("COCOS_CREATOR must point to Creator 3.8.8")
scene = "assets/scenes/Explore.scene"
uuid = json.loads((root / (scene + ".meta")).read_text())["uuid"]
options = {
    "name": "XuebaForest", "platform": "android", "outputName": "android",
    "buildPath": "project://build", "startScene": uuid,
    "scenes": [{"url": "db://" + scene, "uuid": uuid}],
    "debug": True, "md5Cache": False, "sourceMaps": False,
    "packages": {
        "native": {"encrypted": False},
        "android": {
            "sdkPath": os.environ["ANDROID_HOME"], "ndkPath": os.environ["NDK_ROOT"],
            "javaHome": os.environ["JAVA_HOME"], "appABIs": ["arm64-v8a"],
            "packageName": "com.example.xuebattl.forest", "apiLevel": 26,
            "androidInstant": False, "inputSDK": False, "useDebugKeystore": True,
            "orientation": {"landscapeRight": True, "landscapeLeft": True,
                            "portrait": False, "upsideDown": False},
            "renderBackEnd": {"gles3": True, "gles2": False, "vulkan": False},
        },
    },
}
build = root / "build"
build.mkdir(exist_ok=True)
log = build / "f06-creator.log"
with tempfile.NamedTemporaryFile(mode="w", suffix=".json") as cfg:
    json.dump(options, cfg)
    cfg.flush()
    args = [str(editor), "--project", str(root), "--build", "configPath=" + cfg.name]
    if sys.platform == "darwin":
        args.insert(1, "--no-sandbox")
        profile = '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote unix-socket) (remote ip "localhost:*"))'
        args = ["/usr/bin/sandbox-exec", "-p", profile] + args
    print("Creator log:", log, flush=True)
    with log.open("w") as stream:
        code = subprocess.run(args, cwd=root, stdout=stream, stderr=subprocess.STDOUT).returncode
if code not in (0, 36) or "build Task (android) Finished" not in log.read_text():
    sys.exit(f"Creator export failed ({code}). See {log}")
settings = json.loads((build / "android/data/src/settings.json").read_text())
if settings["CocosEngine"] != "3.8.8" or settings["launch"]["launchScene"] != "db://" + scene:
    sys.exit("Export must use Creator 3.8.8 and launch the Explore scene")
display_dir = root / "native/engine/android/app/src/cn/xueba/forest"
display_dir.mkdir(parents=True, exist_ok=True)
shutil.copyfile(Path(__file__).with_name("ForestDisplay.java"), display_dir / "ForestDisplay.java")
print(build / "android/proj")
