"""Loopback fixture for device tests. The UI always uses its real HTTP client."""
import json
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from uuid import uuid4

from f03_startup_check import FIXTURES


def sample(name):
    return json.loads((FIXTURES / (name + ".json")).read_text())


class StudyService:
    def __init__(self):
        self.sprites = sample("get_sprites")["sprites"]
        self.sprites.append(dict(self.sprites[0], spriteId="ba" + "2" * 30, speciesNo=130,
                                 name="齿轮蛙", active=False, xp=70, level=3))
        self.completed = False
        self.book_finished = False
        self.mode = "upgrade"
        self.round = None
        self.steps = []
        self.batches = []
        self.settlements = 0
        self.result = None
        self.starts = []
        self.errors = []

    def get(self, path):
        sprite = next(s for s in self.sprites if s["active"])
        if path == "/api/profile":
            profile = sample("get_profile")["profile"]
            profile.update(grade=4, trainerId="blue", skinId="classic", nickname="小禾",
                           bookId="example-walk-and-lunch", onboardingStep=6,
                           activeSprite={k: sprite[k] for k in ("spriteId", "speciesNo", "xp", "level", "questions")})
            return {"newUser": False, "profile": profile}
        if path == "/api/config":
            return sample("get_config")
        if path == "/api/sprites":
            return {"sprites": self.sprites}
        if path == "/api/plan/today":
            plan = sample("get_plan_today")
            plan.update(completedToday=self.completed, bookCompleted=self.book_finished)
            if self.book_finished:
                plan.update(unit=None)
            return plan
        if path == "/api/fun/permission":
            return {"allowed": True}
        if path == "/api/streak":
            streak = sample("get_streak")
            for i, day in enumerate(streak["week"]):
                day["checkedIn"] = i < (4 if self.completed else 3)
            streak.update(totalDays=7 if self.completed else 6, consecutiveDays=4 if self.completed else 3)
            return streak
        raise ValueError(path)

    def write(self, path, body):
        if path == "/api/heartbeat":
            assert body == {}
            return {"needsRest": False}
        if path == "/api/sprites/active":
            assert any(s["spriteId"] == body["spriteId"] for s in self.sprites)
            for s in self.sprites:
                s["active"] = s["spriteId"] == body["spriteId"]
            return body
        if path == "/api/practice/sessions":
            self.starts.append(body["type"])
            if self.round is None or self.result is not None:
                self.round = sample("practice_" + body["type"])
                self.round["sessionId"] = uuid4().hex
                for i, q in enumerate(self.round["questions"]):
                    q["questionId"] = f"{self.round['sessionId']}-{i + 1}"
                self.steps = []
                if self.mode != "upgrade":
                    # Secondary screenshots start a server-side round with 19 accepted answers.
                    self.steps = [dict(stepNo=i+1, questionId=q["questionId"], type=q["type"], itemId=q["itemId"],
                                       isCorrect=None if q["type"] == "PK-T1" else True, elapsedMs=2400, isRepeat=False)
                                  for i, q in enumerate(self.round["questions"][:-1])]
                self.result = None
            return dict(self.round, completedSteps=len(self.steps), nextStepNo=len(self.steps) + 1)
        base = f"/api/practice/sessions/{self.round['sessionId']}/"
        if path == base + "progress":
            incoming = body["steps"]
            for step in incoming:
                index = step["stepNo"] - 1
                q = self.round["questions"][index]
                assert step["questionId"] == q["questionId"] and step["itemId"] == q["itemId"]
                assert step["type"] == q["type"] and step["elapsedMs"] >= 0
                assert step.get("isCorrect") == (None if q["type"] == "PK-T1" else True)
                assert not step["isRepeat"]
                if index < len(self.steps):
                    assert step == self.steps[index]
                else:
                    assert index == len(self.steps)
                    self.steps.append(step)
            self.batches.append(len(incoming))
            return {"completedSteps": len(self.steps), "nextStepNo": len(self.steps) + 1}
        if path == base + "settle":
            assert len(self.steps) == len(self.round["questions"]) == 20
            self.settlements += 1
            if self.result is not None:
                return self.result
            s = next(s for s in self.sprites if s["active"])
            checked = self.mode == "upgrade" and not self.completed
            valid = self.mode != "invalid"
            result = dict(valid=valid, won=self.mode == "upgrade", accuracy=.95,
                          elapsedMs=sum(x["elapsedMs"] for x in self.steps), checkedIn=checked,
                          advancedBalls=2 if checked else 0, xp=100 if checked else 0,
                          spriteId=s["spriteId"], levelBefore=s["level"], levelAfter=s["level"] + int(checked),
                          xpBefore=s["xp"], xpAfter=15 if checked else s["xp"], dailyCapReached=self.mode == "cap",
                          maxLevel=self.mode == "max", spriteUnavailable=self.mode == "unavailable",
                          milestoneRewards=[dict(day=7, advancedBalls=5, masterBalls=0, cardNo=205)] if checked else [])
            if self.mode == "max":
                result.update(levelBefore=10, levelAfter=10, xpBefore=0, xpAfter=0)
            if self.mode == "unavailable" or not valid:
                for key in ("spriteId", "levelBefore", "levelAfter"):
                    result.pop(key)
                result.update(xpBefore=0, xpAfter=0)
            if checked:
                self.completed = True
                s.update(level=result["levelAfter"], xp=result["xpAfter"])
            self.result = result
            return result
        raise ValueError(path)


@contextmanager
def local_study():
    api, lock = StudyService(), Lock()

    class Handler(BaseHTTPRequestHandler):
        def dispatch(self):
            try:
                with lock:
                    assert self.headers.get("X-User-Id")
                    if self.command == "GET":
                        result = api.get(self.path)
                    else:
                        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                        result = api.write(self.path, body)
                    payload = json.dumps(result).encode()
                self.send_response(200)
            except Exception as exc:
                api.errors.append((self.path, repr(exc)))
                self.send_response(400)
                payload = b'{"error":"BAD_REQUEST"}'
            self.send_header("Connection", "close")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        do_GET = do_PUT = do_POST = dispatch

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield api, server.server_port
        finally:
            server.shutdown()
            thread.join()
