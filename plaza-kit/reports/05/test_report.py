"""Cross-check the published measurements against the two live sampler outputs."""
import json
from math import ceil
from pathlib import Path
import unittest

HERE = Path(__file__).resolve().parent


class TestPlaza05Report(unittest.TestCase):
    def test_report_matches_full_rooms_and_live_counters(self):
        raw = json.loads((HERE / "采样.json").read_text())
        report = (HERE / "压测.md").read_text()
        runs = [raw["capacity"], raw["last-seat"]]
        for run, expected in zip(runs, [(4000, 200), (20, 1)]):
            s, c = run["server"], run["client"]
            self.assertEqual((s["players"], s["rooms"]), expected)
            self.assertGreaterEqual(s["seconds"], 60)
            self.assertGreaterEqual(s["samples"], 2)
            self.assertGreater(s["cpuSeconds"], 0)
            self.assertGreaterEqual(s["rssPeakKiB"], s["rssMinKiB"])
            self.assertGreater(s["rssMinKiB"], 0)
            self.assertGreater(c["observerWireBytes"], c["observerBytes"])
            self.assertGreater(c["observerBytes"], 0)
            self.assertGreater(c["minMovesPerBot"], 0)
            self.assertEqual((c["observerPlayers"], c["observerMovingPeers"], c["observerSelfMoved"]), (20, 19, True))
            buckets = sorted((float(limit), count) for limit, count in s["cumulativeTickBucketsSec"].items())
            counts = [count for _, count in buckets]
            self.assertEqual(counts, sorted(counts))
            self.assertEqual(counts[-1], s["tickCount"])
            self.assertGreater(s["tickCount"], 0)

        def row(name, calc):
            cells = [str(calc(run)) for run in runs]
            self.assertIn("| " + " | ".join([name, *cells]) + " |", report)

        def p99(run):
            sample = run["server"]
            rank = ceil(sample["tickCount"] * 0.99)
            bound = min(float(b) for b, n in sample["cumulativeTickBucketsSec"].items() if n >= rank)
            return f"≤ {bound * 1000:g}"

        row("在线连接 / 满房数", lambda r: f"{r['server']['players']} / {r['server']['rooms']}")
        row("房间拍数", lambda r: r["server"]["tickCount"])
        row("每拍耗时 P99 桶上界（ms）", p99)
        row("实收下行字节（含 WebSocket 帧头）", lambda r: r["client"]["observerWireBytes"])
        row("单客户端下行（KB/s）",
            lambda r: f"{r['client']['observerWireBytes'] / r['client']['sampleSeconds'] / 1000:.3f}")
        row("稳态采样峰值 RSS（KiB）", lambda r: r["server"]["rssPeakKiB"])
        row("进程平均 CPU（单核为 100%）",
            lambda r: f"{100 * r['server']['cpuSeconds'] / r['server']['seconds']:.2f}%")
        full = runs[0]
        bytes_each = (full["server"]["rssPeakKiB"] - full["idleRssKiB"]) * 1024 / full["server"]["players"]
        self.assertIn(f"{bytes_each / 1000:.2f} KB/连接", report)
        self.assertEqual((runs[1]["ready"]["bots"], runs[1]["ready"]["rooms"]), (19, 1))
        self.assertGreater(runs[1]["fill"]["minMovesPerBot"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
