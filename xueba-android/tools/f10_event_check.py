"""F10 assertions on the local event reporter while operating the installed Android app."""
import argparse
from collections import Counter, defaultdict
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
import subprocess
from tempfile import TemporaryFile


def check_journey(lines):
    events = defaultdict(list)
    for line in lines:
        tokens = line.strip().split()
        if not tokens or tokens[0].startswith("-"):
            continue
        fields = dict(token.split("=", 1) for token in tokens[1:])
        events[tokens[0]].append(fields)

    def seen(event, **expected):
        assert any(expected.items() <= fields.items() for fields in events[event]), (event, expected, events[event])

    for step in range(1, 7):
        seen("onboarding_arrived", step=str(step))
        seen("onboarding_completed", step=str(step))
    for entry in ("plan", "study", "fun", "album", "parent"):
        seen("home_entry", entry=entry)
    seen("plan_viewed")
    seen("plan_clicked", action="DailyPk")
    for kind in ("onboarding", "dailyPk"):
        seen("pk_start", type=kind)
        seen("pk_complete", type=kind, valid="true")
    seen("pk_step", type="dailyPk", result="incorrect")
    seen("pk_step", type="dailyPk", result="correct")
    assert all(int(step["elapsedMs"]) >= 0 for step in events["pk_step"])
    seen("settlement_xp")
    assert any(int(value["xp"]) > 0 for value in events["settlement_xp"])
    seen("settlement_level_up")
    assert all(int(value["after"]) > int(value["before"]) for value in events["settlement_level_up"])
    seen("vocab_start")
    seen("vocab_complete", valid="true")
    seen("fun_start_request")
    seen("capture_request", slot="0", ball="advanced")
    seen("capture_result", slot="0", hit="true")
    seen("fun_end", outcome="exit")
    seen("album_viewed", tab="MINE")
    seen("album_viewed", tab="DEX")
    seen("album_viewed", tab="EXCHANGE")
    seen("exchange")
    seen("parent_verification_start")
    seen("parent_verification_pass")
    seen("learning_mode_changed")
    seen("fun_start_denied")
    assert any(fields["reason"] in ("STRICT_DAY", "OUT_OF_WINDOW") for fields in events["fun_start_denied"])
    seen("report_viewed")
    print("F10 verified local analytics from the Android UI and native bridge:", ", ".join(sorted(events)), flush=True)


LOG_FORMAT = ["-b", "main", "-v", "threadtime", "-v", "epoch", "-v", "usec"]
EVENT_FILTER = ["XuebaEvents:I", "*:S"]


def device_time(device):
    return device.run("shell", "date", "+%s.%N").decode().strip()


def verify_window(device, pid, since, until, stream=(), evidence=None):
    """Use the union so log rotation or an interrupted ADB stream cannot lose the other copy."""
    snapshot = device.run("logcat", "-d", *LOG_FORMAT, "-T", since, "--pid=" + pid, *EVENT_FILTER)
    rows = Counter(line.strip() for line in stream) | Counter(line.strip() for line in snapshot.decode().splitlines())
    begin, end = Decimal(since), Decimal(until)
    scoped = []
    for line, count in rows.items():
        columns = line.split(None, 5)
        if len(columns) != 6 or columns[1] != pid or columns[4] != "XuebaEvents:":
            continue
        stamp = Decimal(columns[0])
        if begin <= stamp <= end:
            scoped.extend([(stamp, columns[5])] * count)
    scoped.sort(key=lambda event: event[0])
    if evidence:
        evidence.write_text("".join(f"{stamp} {pid} {message}\n" for stamp, message in scoped), encoding="utf-8")
    print(f"F10 analytics pid={pid} device window={since}..{until}", flush=True)
    check_journey(message for _, message in scoped)


@contextmanager
def journey_events(device, evidence=None):
    from f03_practice_check import PACKAGE

    since = device_time(device)
    with TemporaryFile(mode="w+t", encoding="utf-8") as stream:
        proc = subprocess.Popen([*device.adb, "logcat", *LOG_FORMAT, "-T", since, *EVENT_FILTER], stdout=stream)
        try:
            yield
            # A cold launch starts a new process after this context begins.
            pid = device.run("shell", "pidof", "-s", PACKAGE).decode().strip()
            until = device_time(device)
        finally:
            proc.terminate()
            proc.wait(timeout=10)
        stream.seek(0)
        verify_window(device, pid, since, until, stream, evidence)


if __name__ == "__main__":
    from f03_practice_check import Device

    parser = argparse.ArgumentParser(description="Recheck an existing F10 app process within its recorded device times.")
    parser.add_argument("serial")
    parser.add_argument("--pid", required=True, type=int)
    parser.add_argument("--since", required=True, help="device epoch seconds")
    parser.add_argument("--until", required=True, help="device epoch seconds")
    parser.add_argument("--evidence", type=Path)
    args = parser.parse_args()
    verify_window(Device(args.serial), str(args.pid), args.since, args.until, evidence=args.evidence)
