#!/usr/bin/env python3
"""Verify the F10 prototype mapping, two device runs, handover and installable ordinary APK."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
from zipfile import ZipFile

PROJECT = Path(__file__).resolve().parents[1]


def dimensions(path):
    with path.open("rb") as stream:
        header = stream.read(24)
    assert header.startswith(b"\x89PNG\r\n\x1a\n") and header[12:16] == b"IHDR", path
    return struct.unpack(">II", header[16:24])


def check(root):
    report = root / "reports/f10"
    rows = (report / "原型对照.md").read_text().splitlines()
    expected = {p.stem.split("_", 1)[0]: p for p in (root / "design/mockups/phone").glob("*.png")}
    seen = set()
    for row in rows:
        if not row.startswith("| P"):
            continue
        _, key, ref, capture, comparison, _ = (s.strip() for s in row.split("|"))
        assert key in expected and key not in seen and comparison, row
        paths = [(report / re.search(r"\]\(([^)]+)\)", cell)[1]).resolve() for cell in (ref, capture)]
        assert paths[0] == expected[key] and paths[1].is_relative_to(root / "reports"), row
        assert dimensions(paths[1]) in ((2340, 1080), (1600, 1200)), row
        seen.add(key)
    assert seen == set(expected) and len(seen) == 64, sorted(set(expected) - seen)
    print("F10 OK 64 unique prototypes, device screenshots and individual comparisons")

    for device, size in (("phone", (2340, 1080)), ("tablet", (1600, 1200))):
        for name in ("onboarding-home", "pk-level-up", "check-in", "vocabulary-result", "capture",
                     "captured-album", "exchange-result", "forest-denied", "parent-report", "heartbeat-rest"):
            assert dimensions(report / device / (name + ".png")) == size, (device, name)
        journey = json.loads((report / device / "metrics.json").read_text())
        assert journey["role"] == device and journey["todayQuestions"] == 54
        assert journey["completedPlanDays"] == 1 and journey["funMs"] > 0
        regular = json.loads((report / device / "regular-apk-metrics.json").read_text())
        assert regular["coldActivityMs"] > 0 and regular["tapToDetectedFirstForestFrameMs"] > 0
        assert len(regular["heartbeatIntervalsSeconds"]) >= 2
        print("F10 OK", device, size, "journey, usage and regular APK timing")

    handover = (report / "交接说明.md").read_text()
    for required in ("assembleDebug", "XUEBA_FAKE_DATA", "design/assets/manifest.json", "CompanyLoginGateway",
                     "CompanyEventReporter", "PackagedMedia"):
        assert required in handover, required
    apk = root / "build/f10/xueba-forest-debug.apk"
    with ZipFile(apk) as bundle:
        names = set(bundle.namelist())
        assert not any("f08_observe" in n for n in names)
        assert {"lib/arm64-v8a/libcocos.so", "AndroidManifest.xml", "classes.dex"} <= names
        for entry in ("main.js", "assets/main/index.js"):
            assert bundle.read("assets/" + entry) == (root / "build/android/data" / entry).read_bytes()
    with apk.open("rb") as stream:
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(2**20), b""):
            digest.update(block)
    assert digest.hexdigest() in (report / "验收.md").read_text()
    print("F10 OK handover and ordinary APK", apk.stat().st_size, "bytes", digest.hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--forest", type=Path, default=PROJECT.parent / "cocos-explore-map")
    check(parser.parse_args().forest.resolve())
