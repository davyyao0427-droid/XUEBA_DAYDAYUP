"""Contract fixture for deterministic F08 receipts, available only on the test machine's loopback."""
import time
from collections import Counter
from uuid import uuid4

from f04_service import StudyService, sample


class ForestService(StudyService):
    def __init__(self):
        super().__init__()
        self.restriction = None
        self.ball_balance = {"advanced": 2, "master": 1}
        self.reads = Counter()
        self.run_id = None
        self.attempts = []
        self.accepted = {}
        self.endings = []
        self.run_count = 0
        self.started = 0
        self.drop_first = True

    def get(self, path):
        self.reads[path] += 1
        if path == "/api/fun/permission" and self.restriction:
            return {"allowed": False, "reason": self.restriction}
        if path == "/api/balls":
            return self.ball_balance.copy()
        if path == "/api/sprites/dex":
            dex = sample("get_sprites_dex")
            for card in dex["cards"]:
                card["state"] = "owned" if any(s["speciesNo"] == card["no"] for s in self.sprites) else "seen"
                if card["no"] == 205:
                    card["pityMisses"] = dex["capture"]["pityMisses"]
            dex["owned"] = sum(c["state"] == "owned" for c in dex["cards"])
            return dex
        return super().get(path)

    def write(self, path, body, key):
        if path == "/api/fun/runs":
            assert not self.restriction and body == {}
            self.run_count += 1
            self.accepted = {}
            self.run_id = uuid4().hex
            self.started = time.monotonic()
            run = sample("post_fun_runs")
            run["encounters"][0]["guaranteed"] = self.run_count == 1
            return dict(run, runId=self.run_id)
        base = f"/api/fun/runs/{self.run_id}/"
        if path == base + "captures":
            assert time.monotonic() - self.started >= 30, "early capture"
            slot, ball = body["slot"], body["ballKind"]
            self.attempts.append((slot, ball))
            if slot in self.accepted:
                assert self.accepted[slot]["ballKind"] == ball
                return self.accepted[slot]
            no = [132, 130, 205][slot]
            hit = slot != 1
            card = next(c for c in self.get("/api/sprites/dex")["cards"] if c["no"] == no)
            sprite = None
            if hit:
                sprite = dict(self.sprites[0], spriteId=uuid4().hex, speciesNo=no, level=1, xp=0, active=False,
                              sourceType="capture", obtainedAt="2026-12-04T12:00:00Z")
                sprite.update({k: card[k] for k in ("name", "rarity", "attribute", "skillName", "introduction")})
                self.sprites.append(sprite)
            if ball != "normal":
                assert self.ball_balance[ball] > 0
                self.ball_balance[ball] -= 1
            self.accepted[slot] = dict(slot=slot, ballKind=ball, probability=1.0 if hit else .45,
                                       roll=.25 if hit else .8, hit=hit, pity=slot == 2,
                                       spriteId=sprite["spriteId"] if sprite else None)
            if slot == 0 and self.drop_first:
                self.drop_first = False
                # Hold the committed result beyond the configured client timeout; any retry sees it.
                time.sleep(11)
                raise ConnectionAbortedError
            return self.accepted[slot]
        if path == base + "finish":
            won = body["won"]
            self.endings.append(won)
            return dict(won=won, elapsedMs=int((time.monotonic() - self.started) * 1000),
                        sprites=[dict(spriteId=r["spriteId"], cardNo=[132,130,205][s])
                                 for s, r in self.accepted.items() if r["hit"]])
        return super().write(path, body)
