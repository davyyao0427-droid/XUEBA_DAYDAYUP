"""Stateful loopback fixture for the F05 Android device acceptance flow."""
import json
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from uuid import uuid4

from f04_service import StudyService, sample


class Rejected(Exception):
    def __init__(self, status, code):
        self.status, self.code = status, code


class CollectionService(StudyService):
    def __init__(self):
        super().__init__()
        self.completed_levels = 0
        self.reject_start = False
        self.session_inputs = []
        self.orders = []
        self.award = None
        cards = sample("get_sprites_dex")["cards"]
        self.target = next(c for c in cards if c["no"] == 130)
        self.seen = {130, 134, 135, 137, 142, 150, 160, 228}
        starter = self.sprites[0]
        self.sprites = [starter]
        for no in (132, 129, 129, 129, 138, 148, 155, 158, 205, 225, 246):
            card = next(c for c in cards if c["no"] == no)
            copy = dict(starter, speciesNo=no, spriteId=uuid4().hex, sourceType="capture", xp=0,
                        level=1, questions=0, active=False)
            copy.update({k: card[k] for k in ("name", "rarity", "attribute", "skillName", "introduction")})
            if no != 129 and no != 132:
                copy.update(level=3, xp=10, questions=50)
            if no == 132:
                copy.update(stats={"hp": 72, "attack": 50, "defense": 56, "speed": 32})
            self.sprites.append(copy)
        self.details = self.sprites[1]
        self.materials = [s["spriteId"] for s in self.sprites if s["speciesNo"] == 129 and not s["active"]]

    def get(self, path):
        if path == "/api/vocab/park":
            return dict(sample("vocab_park"), completedLevels=self.completed_levels,
                        unitCompleted=self.completed_levels == 5)
        if path == "/api/balls":
            return sample("get_balls")
        if path == "/api/sprites/dex":
            dex = sample("get_sprites_dex")
            owned = {s["speciesNo"] for s in self.sprites}
            for c in dex["cards"]:
                no = c["no"]
                c["state"] = "owned" if no in owned else "seen" if no in self.seen else "unseen"
            return dict(dex, owned=len(owned))
        return super().get(path)

    def write(self, path, body, key):
        if path == "/api/practice/sessions":
            assert body["type"] == "vocab" and body["unitId"] == "park"
            if self.reject_start or not self.completed:
                raise Rejected(409, "PLAN_NOT_DONE")
            assert body["levelNo"] == self.completed_levels + 1
            self.session_inputs.append(body)
            if self.round is None or self.result:
                self.round = dict(sample("practice_vocab"), sessionId=uuid4().hex, levelNo=body["levelNo"])
                for i, q in enumerate(self.round["questions"]):
                    q["questionId"] = f"{self.round['sessionId']}-{i + 1}"
                self.result = None
                # Simulate a previous server-confirmed checkpoint for the second level.
                answered = len(self.round["questions"]) - 1 if body["levelNo"] == 2 else 0
                self.steps = [dict(stepNo=i+1, questionId=q["questionId"], itemId=q["itemId"], type=q["type"],
                                   elapsedMs=2200, isCorrect=True, isRepeat=False)
                              for i, q in enumerate(self.round["questions"][:answered])]
            return dict(self.round, completedSteps=len(self.steps), nextStepNo=len(self.steps) + 1)
        if path.endswith("/settle"):
            assert path == f"/api/practice/sessions/{self.round['sessionId']}/settle"
            assert len(self.steps) == len(self.round["questions"]) == 30
            if self.result is None:
                self.settlements += 1
                self.completed_levels += 1
                s = next(s for s in self.sprites if s["active"])
                xp = 60 if self.completed_levels == 1 else 0
                self.result = dict(valid=True, accuracy=1., elapsedMs=sum(x["elapsedMs"] for x in self.steps),
                                   checkedIn=False, xp=xp, advancedBalls=int(xp > 0), spriteId=s["spriteId"],
                                   xpBefore=s["xp"], xpAfter=s["xp"] + xp, levelBefore=s["level"], levelAfter=s["level"],
                                   dailyCapReached=False, spriteUnavailable=False, maxLevel=False, milestoneRewards=[])
                s["xp"] += xp
            return self.result
        if path == "/api/sprites/exchange":
            assert key and sorted(body["materialSpriteIds"]) == sorted(self.materials) and body["targetCardNo"] == 130
            self.orders.append((key, body))
            if self.award:
                assert self.orders[-1] == self.orders[0]
                return self.award
            gained = dict(self.sprites[0], spriteId=uuid4().hex, speciesNo=130, name=self.target["name"],
                          active=False, level=1, xp=0, questions=0, sourceType="exchange")
            self.sprites = [s for s in self.sprites if s["spriteId"] not in self.materials] + [gained]
            self.award = dict(spriteId=gained["spriteId"], cardNo=130)
            # The server committed the debit. Drop the connection before sending a receipt.
            raise ConnectionAbortedError
        return super().write(path, body)


@contextmanager
def fixture(service=None):
    api, lock = service or CollectionService(), Lock()
    class Handler(BaseHTTPRequestHandler):
        def dispatch(self):
            try:
                with lock:
                    assert self.headers.get("X-User-Id")
                    if self.command == "GET":
                        data = api.get(self.path)
                    else:
                        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                        data = api.write(self.path, body, self.headers.get("Idempotency-Key"))
                status = 204 if data is None else 200
            except ConnectionAbortedError:
                self.close_connection = True
                return
            except Rejected as exc:
                status, data = exc.status, {"error": exc.code}
            except Exception as exc:
                api.errors.append((self.path, repr(exc)))
                status, data = 400, {"error": "BAD_REQUEST"}
            payload = b"" if status == 204 else json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Connection", "close")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        do_GET = do_POST = do_PUT = dispatch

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
