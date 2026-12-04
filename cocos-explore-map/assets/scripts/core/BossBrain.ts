import { BOSS as B } from './Constants';
import { Pc } from './Pc';

export type BossState = 'exploring' | 'intro' | 'fight' | 'portal' | 'victory' | 'defeat';
export type BossPattern = 'signature' | (typeof B.patterns)[number] | (typeof B.furyPatterns)[number];

export function guardianNumber(roster: readonly { no: number }[], seed: number, stage: number = B.stage) {
  const numbers = roster.map((s) => s.no).sort((a, b) => a - b);
  if (!numbers.length) throw new Error('守护者目录为空');
  const index = (((seed + stage) % numbers.length) + numbers.length) % numbers.length;
  return numbers[index];
}

export class BossBrain {
  state: BossState = 'exploring';
  introTime = 0;
  fightTime = 0;
  phase = 1;
  enraged = false;
  move?: BossPattern;
  moveTime = 0;
  private readonly rng: Pc;
  private cooldown: number = B.firstCast;
  private sinceEscort = 0;
  private signatureNext = false;
  private last?: BossPattern;

  constructor(seed: number) {
    this.rng = new Pc(seed);
  }

  wake() {
    if (this.state !== 'exploring') return false;
    this.state = 'intro';
    return true;
  }
  advanceIntro(dt: number) {
    if (this.state !== 'intro') return;
    this.introTime = Math.min(B.intro, this.introTime + dt);
    if (this.introTime >= B.intro - 1e-9) this.state = 'fight';
  }
  health(hp: number, max: number) {
    if (this.state !== 'fight') return;
    this.phase = hp <= B.phases[1] * max ? 3 : hp <= B.phases[0] * max ? 2 : 1;
    if (!this.enraged && hp < B.fury * max) {
      this.enraged = true;
      this.cooldown = Math.min(this.cooldown, B.furyCast);
    }
  }
  get damageTaken() {
    const overtime = Math.max(0, this.fightTime - B.exhaustionDelay * B.fightSeconds);
    return Math.min(B.exhaustionCap, 2 ** (overtime / B.exhaustionDouble));
  }
  moveMultiplier(distance: number) {
    return (this.enraged ? B.furySpeed : 1) * (distance > B.farDistance ? B.pursuit : 1);
  }
  advanceFight(dt: number, cast: (pattern: BossPattern) => number, summon: () => void) {
    if (this.state !== 'fight') return;
    this.fightTime += dt;
    this.sinceEscort += dt;
    const interval = this.enraged ? B.furyEscortEvery : B.escortEvery;
    if (this.sinceEscort + 1e-9 >= interval) {
      this.sinceEscort = 0;
      summon();
    }
    this.moveTime = Math.max(0, this.moveTime - dt);
    this.cooldown -= dt * (this.enraged ? B.furySpeed : 1);
    if (this.cooldown > 1e-9) return;
    let pattern: BossPattern = 'signature';
    if (!this.signatureNext) {
      const pool: readonly BossPattern[] = this.enraged ? [...B.patterns, ...B.furyPatterns] : B.patterns;
      const choices = pool.filter((p) => p !== this.last);
      pattern = choices[Math.floor(this.rng.next() * choices.length)];
      this.last = pattern;
    }
    this.signatureNext = !this.signatureNext;
    this.move = pattern;
    this.moveTime = B.moveLabel;
    this.cooldown += cast(pattern);
  }
  killed() {
    if (this.state !== 'fight') return false;
    this.state = 'portal';
    return true;
  }
  enterPortal() {
    if (this.state !== 'portal') return false;
    this.state = 'victory';
    return true;
  }
  lose() {
    if (this.state === 'victory' || this.state === 'defeat') return false;
    this.state = 'defeat';
    return true;
  }
}
