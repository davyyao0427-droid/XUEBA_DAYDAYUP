"""Loopback test accounts for F09. The app uses its regular Retrofit transport and private journal."""
from copy import deepcopy
from uuid import uuid4

from f04_service import StudyService, sample
from f05_service import Rejected
from f08_service import ForestService


class FamilyService(ForestService):
    def __init__(self, new=False):
        super().__init__()
        self.new = new
        self.empty_report = True
        self.profile = sample("get_profile")["profile"] if new else super().get("/api/profile")["profile"]
        self.books = sample("get_textbooks")["textbooks"]
        # A second open book exercises switching without changing the one-book shipped catalog.
        if not new:
            self.books.append(dict(self.books[0], bookId="fixture-second", name="验收教材", current=False))
        self.control = dict(sample("get_parent_control"), allowedWindow=None)
        self.saved_controls = []
        self.profile_writes = []
        self.extensions = []
        self.feedback = []
        self.rest = False
        self.acknowledged = {}
        self.hold_balls = False
        self.ball_attempts = 0
        if new:
            self.sprites = []
            self.ball_balance = {"advanced": 0, "master": 0}

    def get(self, path):
        if path == "/api/profile":
            return {"newUser": self.profile["onboardingStep"] == 0, "profile": deepcopy(self.profile)}
        if path == "/api/textbooks":
            return {"textbooks": [dict(b, current=b["bookId"] == self.profile["bookId"]) for b in self.books]}
        if path == "/api/config":
            return sample("get_config")
        if path == "/api/plan/today":
            plan = super().get(path)
            if self.profile["bookId"] == "fixture-second":
                plan["unit"].update(unitId="kitchen", unitNo=2, name="厨房午餐")
                plan["unit"]["days"][0]["words"] = sample("vocab_kitchen")["words"][:5]
            return dict(plan, textbook=next(b for b in self.get("/api/textbooks")["textbooks"] if b["current"]))
        if path in ("/api/vocab/park", "/api/vocab/kitchen"):
            return sample("vocab_" + path.rsplit("/", 1)[1])
        if path == "/api/parent/control":
            self.reads[path] += 1
            return deepcopy(self.control)
        if path == "/api/parent/report?range=7d":
            if not self.empty_report:
                return sample("get_parent_report")
            period = dict(studyMs=0, funMs=0, completedPlanDays=0, questionCount=0, accuracy=0.,
                          newSprites=[], topCompanions=[])
            return dict(today=period, last7Days=period, topMistakes=[])
        if path == "/api/sprites":
            return {"sprites": self.sprites}
        return super().get(path)

    def write(self, path, body, key):
        if path == "/api/parent/control":
            assert set(body) == set(self.control) and set(body["weekend"]) == {"funDailyMinutes", "studyBeforePlay"}
            self.control = deepcopy(body)
            self.saved_controls.append(deepcopy(body))
            return body
        if path == "/api/heartbeat":
            assert body == {}
            return {"needsRest": self.rest}
        if path == "/api/parent/extend":
            assert body in ({"minutes": 15}, {"minutes": 30})
            self.extensions.append(body["minutes"])
            self.rest = False
            return {"needsRest": False}
        if path == "/api/feedback":
            assert set(body) == {"text"} and 1 <= len(body["text"].strip()) <= 500
            self.feedback.append(body["text"])
            return None
        if path == "/api/profile":
            assert set(body) <= {"bookId", "trainerId", "skinId", "nickname", "role", "grade"}
            assert body.get("bookId") is None or body["bookId"] in {b["bookId"] for b in self.books}
            self.profile_writes.append(deepcopy(body))
            self.profile.update(body)
            return self.get(path)
        if path.startswith("/api/onboarding/"):
            return self.onboard(int(path.split("/")[-1]), body)
        if path == "/api/practice/sessions":
            assert body == {"type": "onboarding"}
            if self.result is not None:
                raise Rejected(400, "BAD_REQUEST")
            if self.round is None:
                self.round = dict(sample("practice_onboarding"), sessionId=uuid4().hex)
            return dict(self.round, completedSteps=len(self.steps), nextStepNo=len(self.steps) + 1)
        if path.endswith("/progress"):
            return StudyService.write(self, path, body)
        if path.endswith("/settle"):
            assert self.round and path == f"/api/practice/sessions/{self.round['sessionId']}/settle"
            assert len(self.steps) == 3
            if self.result is None:
                self.settlements += 1
                sprite = self.sprites[0]
                sprite.update(xp=30, questions=3)
                self.profile["activeSprite"].update(xp=30, questions=3)
                self.result = dict(valid=True, accuracy=1., elapsedMs=sum(s["elapsedMs"] for s in self.steps),
                                   xp=30, advancedBalls=0, spriteId=sprite["spriteId"], levelBefore=1, levelAfter=1,
                                   xpBefore=0, xpAfter=30, maxLevel=False, spriteUnavailable=False, checkedIn=False,
                                   dailyCapReached=False, milestoneRewards=[])
                self.empty_report = False
            return self.result
        return super().write(path, body, key)

    def onboard(self, step, body):
        if step == 6:
            self.ball_attempts += 1
            if self.hold_balls:
                raise Rejected(503, "DEPENDENCY_UNAVAILABLE")
        if step in self.acknowledged:
            return self.acknowledged[step]
        assert step == self.profile["onboardingStep"] + 1
        fields = {1: {"role", "grade"}, 2: {"bookId"}, 3: {"trainerId", "skinId", "nickname"},
                  4: {"cardNo"}, 5: set(), 6: set()}
        assert set(body) == fields[step]
        if step <= 3:
            self.profile.update(body)
        elif step == 4:
            card = next(c for c in sample("get_sprites_dex")["cards"] if c["no"] == body["cardNo"])
            starter = dict(sample("get_sprites")["sprites"][0], speciesNo=card["no"], spriteId=uuid4().hex, xp=0, questions=0)
            starter.update({k: card[k] for k in ("name", "rarity", "attribute", "skillName", "introduction")})
            self.sprites.append(starter)
            self.profile["activeSprite"] = {k: starter[k] for k in ("speciesNo", "spriteId", "level", "xp", "questions")}
        elif step == 5:
            if self.result is None:
                raise Rejected(400, "BAD_REQUEST")
            assert self.settlements == 1
        elif step == 6:
            self.ball_balance["advanced"] += 2
        self.profile["onboardingStep"] = step
        self.acknowledged[step] = self.get("/api/profile")
        return self.acknowledged[step]
