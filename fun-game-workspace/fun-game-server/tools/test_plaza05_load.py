"""Measure a disposable local plaza node. PLAZA_INTERNAL_TOKEN authenticates metrics."""
import argparse
from contextlib import contextmanager
from http.client import HTTPConnection
from ipaddress import ip_address
import json
import os
import select
import subprocess
import sys
import time
from urllib.parse import urlsplit


TICKS = "fp_plaza_tick_duration_seconds"


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def metrics(admin):
    url = urlsplit(admin)
    host = "127.0.0.1" if url.hostname == "localhost" else url.hostname
    require(url.scheme == "http" and ip_address(host).is_loopback and url.path in ("", "/"),
            "admin must be an HTTP loopback origin")
    connection = HTTPConnection(host, url.port, timeout=4)
    try:
        connection.request("GET", "/metrics", headers={"X-Internal-Token": os.environ["PLAZA_INTERNAL_TOKEN"]})
        response = connection.getresponse()
        require(response.status == 200, f"metrics returned HTTP {response.status}")
        values = {}
        for line in response.read().decode().splitlines():
            if line.startswith("fp_plaza_"):
                key, value = line.split()
                values[key] = float(value)
        return values
    finally:
        connection.close()


def process_sample(pid):
    # ps(1) reports RSS in KiB and cumulative user + system CPU in [[days-]hh:]mm:ss.
    rss, cpu = subprocess.check_output(["ps", "-p", str(pid), "-o", "rss=,time="], text=True).split()
    days, _, clock = cpu.rpartition("-")
    seconds = 0.0
    for component in clock.split(":"):
        seconds = seconds * 60 + float(component)
    return time.monotonic(), int(rss), int(days or 0) * 86400 + seconds


def check_occupancy(values, players, rooms):
    actual = int(values["fp_plaza_players"]), int(values["fp_plaza_rooms"])
    require(actual == (players, rooms), f"node has {actual}, expected {(players, rooms)}")


@contextmanager
def bots(args, *options):
    command = [args.bots, "-url", args.profile, "-workers", str(args.workers), *options]
    child = subprocess.Popen(command, stdout=subprocess.PIPE, text=True)
    try:
        readable, _, _ = select.select([child.stdout], [], [], 1800)
        require(readable, "timed out waiting for bot setup")
        line = child.stdout.readline()
        require(line, f"bot setup failed, status {child.poll()}")
        ready = json.loads(line)
        require(ready.get("event") == "ready", f"unexpected ready event {ready}")
        print(f"connected {ready['bots']} bot(s)", file=sys.stderr, flush=True)
        yield child, ready
    finally:
        if child.poll() is None:
            child.terminate()
        try:
            child.wait(timeout=10)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
        child.stdout.close()


def summary(child):
    output, _ = child.communicate(timeout=40)
    require(child.returncode == 0, f"bots exited with {child.returncode}")
    result = json.loads(output)
    require(result["event"] == "summary" and result["moves"] > 0 and result["minMovesPerBot"] > 0,
            "missing successful movement for one or more bots")
    return result


def measure(args, players, rooms):
    before = metrics(args.admin)
    check_occupancy(before, players, rooms)
    points = [process_sample(args.pid)]
    current = before
    deadline = points[0][0] + args.seconds
    while points[-1][0] < deadline:
        time.sleep(min(1.0, deadline - points[-1][0]))
        current = metrics(args.admin)
        check_occupancy(current, players, rooms)
        points.append(process_sample(args.pid))

    elapsed = points[-1][0] - points[0][0]
    cpu = points[-1][2] - points[0][2]
    delta = lambda key: current[key] - before[key]
    buckets = {k.split('"')[1]: int(delta(k)) for k in before if k.startswith(TICKS + "_bucket{")}
    count = int(delta(TICKS + "_count"))
    require(count > 0 and count == buckets["+Inf"], "missing room tick samples")
    require(delta("fp_plaza_messages_received_total") > 0 and delta("fp_plaza_messages_sent_total") > 0,
            "server did not exchange messages during sample")
    return {
        "players": players, "rooms": rooms, "samples": len(points), "seconds": elapsed,
        "tickCount": count, "tickSecondsSum": delta(TICKS + "_sum"), "cumulativeTickBucketsSec": buckets,
        "messagesReceived": int(delta("fp_plaza_messages_received_total")),
        "messagesSent": int(delta("fp_plaza_messages_sent_total")),
        "rssStartKiB": points[0][1], "rssMinKiB": min(p[1] for p in points),
        "rssPeakKiB": max(p[1] for p in points), "rssEndKiB": points[-1][1],
        "cpuSeconds": cpu, "cpuPercentOneCore": 100 * cpu / elapsed,
    }


def observed_full_room(result, seconds):
    require(result["observerPlayers"] == 20 and result["observerMovingPeers"] == 19 and result["observerSelfMoved"],
            "observer did not see every seat move")
    require(result["sampleSeconds"] >= seconds and result["observerWireBytes"] > result["observerBytes"] > 0,
            "incomplete client downstream sample")


def TestPlaza05FullNode(args):
    count = args.rooms * 20
    with bots(args, "-count", str(count), "-duration", f"{args.seconds + 5}s") as (child, ready):
        require((ready["bots"], ready["fullRooms"]) == (count, args.rooms), "incomplete bot cohort")
        window = measure(args, count, args.rooms)
        measured = summary(child)
    observed_full_room(measured, args.seconds)
    return {"server": window, "client": measured, "ready": ready}


def TestPlaza05LastSeat(args):
    with bots(args, "-leave-free", "1", "-duration", f"{args.seconds + 25}s") as (fill, ready):
        require((ready["bots"], ready["rooms"]) == (19, 1), "19 bots did not share one room")
        check_occupancy(metrics(args.admin), 19, 1)
        with bots(args, "-count", "1", "-duration", f"{args.seconds + 5}s") as (last, last_ready):
            require(last_ready["bots"] == 1, "missing independent twentieth client")
            window = measure(args, 20, 1)
            observer = summary(last)
        observed_full_room(observer, args.seconds)
        fill_result = summary(fill)
    return {"server": window, "client": observer, "ready": ready, "fill": fill_result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("capacity", "last-seat"))
    parser.add_argument("--bots", required=True, help="path to the built plaza-bots binary")
    parser.add_argument("--pid", required=True, type=int, help="plaza-server PID")
    parser.add_argument("--profile", default="http://127.0.0.1:8081")
    parser.add_argument("--admin", default="http://127.0.0.1:8091")
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument("--rooms", type=int, default=200, help="full rooms in capacity mode")
    args = parser.parse_args()
    if min(args.seconds, args.rooms, args.workers, args.pid) < 1:
        parser.error("seconds, rooms, workers and pid must be positive")
    check_occupancy(metrics(args.admin), 0, 0)
    _, idle_rss, _ = process_sample(args.pid)
    case = TestPlaza05FullNode if args.mode == "capacity" else TestPlaza05LastSeat
    result = case(args)
    # Client close and room removal can finish on different goroutines.
    deadline = time.monotonic() + 30
    while True:
        remaining = metrics(args.admin)
        if (remaining["fp_plaza_players"], remaining["fp_plaza_rooms"]) == (0, 0):
            break
        require(time.monotonic() < deadline, "cohort did not release all seats")
        time.sleep(0.1)
    result.update(test=case.__name__, idleRssKiB=idle_rss)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
