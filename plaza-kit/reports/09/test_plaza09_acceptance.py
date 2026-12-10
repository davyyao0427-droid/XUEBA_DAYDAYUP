#!/usr/bin/env python3
"""Automated Plaza09 acceptance checks covering dual-emulator records, PLZ checklist, APK, and handover."""
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import unittest
from zipfile import ZipFile

REPORT_DIR = Path(__file__).resolve().parent
PLAZA_KIT = REPORT_DIR.parent.parent
WORKSPACE = PLAZA_KIT.parent
APK_PATH = WORKSPACE / "xueba-android/app/build/outputs/apk/debug/app-debug.apk"


def png_dimensions(path: Path):
    assert path.is_file(), f"missing screenshot: {path}"
    header = path.read_bytes()[:24]
    assert header[:8] == b"\x89PNG\r\n\x1a\n", f"invalid PNG header: {path}"
    return struct.unpack(">II", header[16:24])


class TestPlaza09Acceptance(unittest.TestCase):
    def test_plaza09_dual_simulator_journeys_and_screenshots(self):
        for role, avd, dims, panel in (
            ("phone", "Xueba_Phone", (2340, 1080), "FunVictory"),
            ("tablet", "Xueba_Tablet", (1600, 1200), "FunDefeat"),
        ):
            record_path = REPORT_DIR / f"{role}-journey.json"
            self.assertTrue(record_path.is_file(), f"missing {record_path}")
            rec = json.loads(record_path.read_text())
            self.assertEqual(rec["role"], role)
            self.assertEqual(rec["avd"], avd)
            self.assertEqual(tuple(rec["screen"]), dims)
            self.assertGreaterEqual(rec["walk_distance_cm"], 100.0)
            self.assertEqual(rec["captured_sprite"]["sourceType"], "capture")
            self.assertEqual(rec["settlement_panel"], panel)
            self.assertIn("回广场", rec["settlement_buttons"])
            self.assertIn("再来一局", rec["settlement_buttons"])
            if role == "tablet":
                self.assertIn("带它去学习", rec["settlement_buttons"])
            self.assertTrue(rec["same_game_pid_across_roundtrip"])
            self.assertTrue(rec["host_bound_during_game"])
            self.assertTrue(rec["host_unbound_after_exit"])

            acc = rec["accounting"]
            self.assertEqual(acc["ended_plaza_sessions"], 2)
            self.assertGreater(acc["plaza_counted_ms"], 0)
            self.assertEqual(acc["daily_fun_runs"], 1)
            self.assertGreater(acc["daily_total_fun_ms"], acc["plaza_counted_ms"])
            self.assertEqual(acc["parent_report_today_fun_ms"], acc["daily_total_fun_ms"])

            for step_shot in (
                "01-preparation",
                "02-plaza",
                "03-matching",
                "04-forest",
                "05-capture",
                "06-settlement",
                "07-returned-plaza",
                "08-returned-home",
                "09-captured-album",
            ):
                self.assertEqual(png_dimensions(REPORT_DIR / f"{role}-{step_shot}.png"), dims)

        reg_path = REPORT_DIR / "regular-scenarios.json"
        self.assertTrue(reg_path.is_file(), "missing regular-scenarios.json")
        reg = json.loads(reg_path.read_text())

        full = reg["full_room_20"]
        self.assertEqual(full["bots_count"], 19)
        self.assertEqual(full["hud_count"], "20 / 20")
        self.assertGreaterEqual(full["sample_seconds"], 58.0)
        self.assertGreater(full["surface_average_fps"], 20.0)
        self.assertGreater(full["websocket_bytes"]["up"], 0)
        self.assertGreater(full["websocket_bytes"]["down"], 0)
        self.assertLessEqual(full["traffic_kB_per_min"], 300.0)
        self.assertEqual(png_dimensions(REPORT_DIR / full["screenshot"]), (1600, 1200))

        limit = reg["parent_limit_1min"]
        self.assertEqual(limit["kicked_dialog_text"], "今天的游戏时间用完啦")
        self.assertEqual(limit["reentry_http_403_code"], "FUN_TIME_USED_UP")
        self.assertGreaterEqual(limit["plaza_session_credited_ms"], 55_000)
        self.assertEqual(
            limit["parent_report_fun_ms_after"],
            limit["parent_report_fun_ms_before"] + limit["plaza_session_credited_ms"],
        )
        for shot_name in limit["screenshots"]:
            self.assertEqual(png_dimensions(REPORT_DIR / shot_name), (1600, 1200))

        exc = reg["exceptions"]
        self.assertTrue(exc["disconnect_and_recover"]["recovered_online"])
        self.assertNotEqual(
            exc["restart_plaza_server"]["old_node_pid"],
            exc["restart_plaza_server"]["new_node_pid"],
        )
        self.assertTrue(exc["restart_plaza_server"]["migrated_to_new_session"])
        self.assertTrue(exc["disconnect_during_match"]["forest_explorable_offline"])
        self.assertTrue(exc["background_1min_and_resume"]["previous_session_ended"])
        self.assertTrue(exc["background_1min_and_resume"]["rejoined_fresh_session"])
        for shot_name in (
            "exception-01-reconnecting.png",
            "exception-01-recovered.png",
            "exception-02-server-restarted.png",
            "exception-03-match-offline.png",
            "exception-03-forest-explorable.png",
            "exception-04-foreground-rejoined.png",
        ):
            self.assertEqual(png_dimensions(REPORT_DIR / shot_name), (1600, 1200))

    def test_plaza09_requirements_checklist_covers_all_plz(self):
        req_doc = (PLAZA_KIT / "需求文档.md").read_text()
        expected_ids = sorted(set(re.findall(r"\bPLZ-\d{2}\b", req_doc)))
        self.assertEqual(len(expected_ids), 38)

        checklist_path = REPORT_DIR / "需求核对.md"
        self.assertTrue(checklist_path.is_file(), "missing 需求核对.md")
        checklist_text = checklist_path.read_text()

        rows = {}
        for line in checklist_text.splitlines():
            m = re.match(r"^\|\s*(PLZ-\d{2})\s*\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|", line)
            if m:
                plz_id = m.group(1)
                self.assertNotIn(plz_id, rows, f"duplicate row for {plz_id}")
                rows[plz_id] = {
                    "desc": m.group(2).strip(),
                    "cards": m.group(3).strip(),
                    "evidence": m.group(4).strip(),
                    "status": m.group(5).strip(),
                }

        self.assertEqual(sorted(rows.keys()), expected_ids)
        for plz_id, info in rows.items():
            self.assertTrue(info["evidence"], f"{plz_id} missing evidence")
            self.assertTrue(info["status"], f"{plz_id} missing result/deviation")
            self.assertNotIn("待验证", info["status"], f"{plz_id} still marked 待验证")

        self.assertIn("FPS", rows["PLZ-52"]["evidence"] + " " + rows["PLZ-52"]["status"])
        self.assertTrue(
            re.search(r"(KB|kB|字节)", rows["PLZ-53"]["evidence"] + " " + rows["PLZ-53"]["status"]),
            "PLZ-53 must state measured traffic",
        )
        for event_key in (
            "plaza_join_request",
            "plaza_join_result",
            "plaza_leave",
            "plaza_match",
            "plaza_reconnect",
            "plaza_skip",
            "plaza_settlement_choice",
        ):
            self.assertIn(event_key, checklist_text)

    def test_plaza09_installable_debug_apk(self):
        self.assertTrue(APK_PATH.is_file(), f"missing APK: {APK_PATH}")
        reg = json.loads((REPORT_DIR / "regular-scenarios.json").read_text())
        recorded = reg["delivered_apk"]
        self.assertEqual(APK_PATH.stat().st_size, recorded["size_bytes"])

        digest = hashlib.sha256(APK_PATH.read_bytes()).hexdigest()
        self.assertEqual(digest, recorded["sha256"])

        with ZipFile(APK_PATH) as zf:
            self.assertIsNone(zf.testzip())
            names = set(zf.namelist())
            self.assertIn("assets/xueba-forest-host", names)
            self.assertFalse(any("observe" in n.lower() for n in names if n.startswith("assets/")))
            self.assertNotIn(b"observe", zf.read("assets/main.js").lower())
            settings = json.loads(zf.read("assets/src/settings.json"))
            self.assertEqual(settings["CocosEngine"], "3.8.8")
            self.assertEqual(settings["launch"]["launchScene"], "db://assets/scenes/Explore.scene")
            with zf.open("lib/arm64-v8a/libcocos.so") as so:
                hdr = so.read(20)
                self.assertEqual(hdr[:4], b"\x7fELF")
                self.assertEqual(int.from_bytes(hdr[18:20], "little"), 183)

        sdk = Path(os.getenv("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
        apksigner = sdk / "build-tools/35.0.0/apksigner"
        if apksigner.is_file():
            env = os.environ.copy()
            jdk = Path.home() / "Library/Android/tools-downloads/jdk-17.0.21+9/Contents/Home"
            if jdk.is_dir():
                env.setdefault("JAVA_HOME", str(jdk))
            subprocess.run([str(apksigner), "verify", str(APK_PATH)], check=True, env=env, timeout=30)

    def test_plaza09_handover_documentation(self):
        handover_path = REPORT_DIR / "交接说明.md"
        self.assertTrue(handover_path.is_file(), "missing 交接说明.md")
        text = handover_path.read_text()
        for required in (
            "profile-api",
            "plaza-server",
            "plaza-bots",
            "-leave-free 1",
            "PLAZA_INTERNAL_TOKEN",
            "PLAZA_PUBLIC_WS_URL",
            "PLAZA_PROFILE_API_URL",
            "网关",
            "回滚",
            "已知限制",
            "需要人处理",
            "自行决定的事项",
        ):
            self.assertIn(required, text, f"handover missing section/keyword: {required}")


if __name__ == "__main__":
    unittest.main()
