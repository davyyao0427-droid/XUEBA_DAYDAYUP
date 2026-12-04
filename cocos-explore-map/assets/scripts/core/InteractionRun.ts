import { percent } from './Balance';
import { PAD, REWARDS as R, SITES } from './Constants';
import { makeSite, nearestSite, type Site } from './Interactables';
import { Inventory, type Offer } from './Inventory';
import { Pc } from './Pc';
import { QuizQueue, type QuizProvider, type QuizKind } from './QuizProvider';

export type BattleEvent = {
  type: 'challenge' | 'altar-wave' | 'ambush' | 'wake-boss' | 'enter-portal';
  siteId: number;
  x: number;
  z: number;
  species: number[];
  tint?: string;
  eliteCount?: number;
};
export type Effect = 'open' | 'smash' | 'heal' | 'release' | 'bless' | 'wave' | 'pickup' | 'bounce' | 'notice';
type Pending = { phase: 'loading'; site: Site };
type Session =
  | Pending
  | { phase: 'quiz'; site: Site; queue: QuizQueue }
  | { phase: 'reward'; site: Site; offers: Offer[]; picks: number };
type Hooks = {
  effect?: (site: Site, type: Effect, text: string) => void;
  battle?: (event: BattleEvent) => void;
  // A future App adapter can delegate to englishAltars.gate / GameBallChallenges.gate.
  // True means the parent owns the quiz until it calls passed or cancelled.
  hostGate?: (kind: QuizKind, site: Site, passed: () => void, cancelled: () => void) => boolean;
};

function percentChange(multiplier: number) {
  return (multiplier >= 1 ? '+' : '') + percent(multiplier - 1);
}

export class InteractionRun {
  readonly sites: Site[];
  readonly bag: Inventory;
  session?: Session;
  private provider: QuizProvider;
  private roster: readonly number[];
  private rng: Pc;
  private height: (x: number, z: number) => number;
  private hooks: Hooks;
  private waves = new Set<number>();

  constructor(
    sites: Site[],
    bag: Inventory,
    provider: QuizProvider,
    roster: readonly number[],
    rng: Pc,
    height: (x: number, z: number) => number,
    hooks: Hooks = {},
  ) {
    this.sites = sites;
    this.bag = bag;
    this.provider = provider;
    this.roster = roster;
    this.rng = rng;
    this.height = height;
    this.hooks = hooks;
  }

  nearest(x: number, z: number) {
    return nearestSite(this.sites, x, z);
  }
  private signal(site: Site, type: Effect, text: string) {
    this.hooks.effect?.(site, type, text);
  }
  private species() {
    return this.roster[Math.floor(this.rng.next() * this.roster.length)];
  }
  private battle(site: Site, type: BattleEvent['type'], species: number[], extra: Partial<BattleEvent> = {}) {
    this.hooks.battle?.({ type, siteId: site.id, x: site.x, z: site.z, species, ...extra });
  }
  private add(kind: Site['kind'], x: number, z: number) {
    const p = makeSite(this.sites.length, kind, x, this.height(x, z), z);
    this.sites.push(p);
    return p;
  }
  async interact(x: number, z: number) {
    const site = this.nearest(x, z);
    if (!site || this.session) return;
    switch (site.kind) {
      case 'altar':
        if (Math.hypot(x - site.x, z - site.z) > site.r) {
          this.signal(site, 'notice', '请走进祭坛光圈');
          return;
        }
        return this.beginQuiz(site, 'altar');
      case 'chest':
      case 'freechest':
      case 'cursedchest':
        return this.beginQuiz(site, 'chest');
      case 'rock': {
        site.used = true;
        const coins = this.bag.rockGold(this.rng.next());
        if (this.rng.next() < R.rockChance) {
          const item = this.bag.itemOffers(this.rng, 0, 1)[0];
          if (item) this.add('pickup', site.x, site.z).itemId = item.id;
        }
        this.signal(site, 'smash', '碎石  ·  金币 +' + coins);
        break;
      }
      case 'berry': {
        site.used = true;
        const heal = this.bag.healBerry();
        this.signal(site, 'heal', heal ? '浆果  ·  生命 +' + Math.round(heal) : '吃下浆果  ·  生命已满');
        break;
      }
      case 'cage':
        if (site.species === undefined || !this.bag.release(site.species)) {
          this.signal(site, 'notice', '需要 ' + this.bag.cageCost + ' 金币  ·  砸开金纹石可获得金币');
          break;
        }
        site.used = true;
        this.signal(site, 'release', '研究度 +' + R.research);
        break;
      case 'challenge': {
        site.used = true;
        this.waves.add(site.id);
        const count = R.challengeBase + R.challengePerStage * R.stage;
        this.battle(site, 'challenge', Array(count).fill(this.species()), {
          eliteCount: 1 + Math.floor(R.stage / 2),
        });
        this.signal(site, 'wave', '挑战已开启  ·  清除波次后出现宝箱');
        break;
      }
      case 'greed':
        site.used = true;
        this.bag.greed();
        this.signal(site, 'bless', '难度 ' + percentChange(R.greedDifficulty) + '  ·  经验与金币 ' + percentChange(R.greedBonus));
        break;
      case 'cursed': {
        site.used = true;
        this.bag.curse();
        const item = this.bag.itemOffers(this.rng, R.rare, 1)[0];
        if (item) this.bag.grant(item.id);
        this.signal(site, 'bless', '敌人预算 ' + percentChange(R.curseEnemies) + '  ·  难度 ' + percentChange(R.curseDifficulty) + (item ? '  ·  ' + item.name : ''));
        break;
      }
      case 'boss':
      case 'portal':
        site.used = true;
        this.battle(site, site.kind === 'boss' ? 'wake-boss' : 'enter-portal', []);
        this.signal(site, 'wave', site.kind === 'boss' ? '守护者祭坛已唤醒' : '已进入传送门');
        break;
    }
  }
  private async beginQuiz(site: Site, kind: QuizKind) {
    const pending: Pending = { phase: 'loading', site };
    this.session = pending;
    try {
      if (
        this.hooks.hostGate?.(
          kind,
          site,
          () => {
            if (this.session === pending) this.offer(site);
          },
          () => {
            if (this.session === pending) this.cancelQuiz();
          },
        )
      )
        return;
      const count = kind === 'chest' ? R.quizChest : R.quizAltar;
      const questions = await this.provider.getQuestions(kind, count);
      if (this.session !== pending) return;
      if (questions.length !== count) throw new Error('题库返回的题数不符');
      this.session = { phase: 'quiz', site, queue: new QuizQueue(questions) };
    } catch (error) {
      if (this.session !== pending) return;
      this.session = undefined;
      throw error;
    }
  }
  cancelQuiz() {
    if (this.session?.phase !== 'reward') this.session = undefined;
  }
  answer(answer: readonly number[]) {
    const s = this.session;
    if (s?.phase !== 'quiz') return false;
    const correct = s.queue.submit(answer);
    if (s.queue.done) this.offer(s.site);
    return correct;
  }
  private offer(site: Site) {
    const altar = site.kind === 'altar';
    const min =
      site.kind === 'freechest'
        ? 1
        : site.kind === 'cursedchest'
          ? this.rng.next() < Math.min(R.chestRareCap, R.chestRareBase * (1 + this.bag.stat('luck', 0) / 100))
            ? R.rare
            : 1
          : 0;
    const offers = altar ? this.bag.blessingOffers(this.rng, site.tier) : this.bag.itemOffers(this.rng, min);
    this.session = { phase: 'reward', site, offers, picks: altar && site.tier === 3 ? R.goldPicks : 1 };
    site.used = true;
    if (site.kind === 'chest') this.bag.chestsBought++;
    if (site.kind === 'cursedchest') {
      this.bag.ambush();
      this.battle(
        site,
        'ambush',
        Array.from({ length: R.ambushBase + R.ambushPerStage * R.stage }, () => this.species()),
        { tint: R.curseTint },
      );
    }
    if (altar && R.altarWaves[site.tier])
      this.battle(
        site,
        'altar-wave',
        Array.from({ length: R.altarWaves[site.tier] }, () => this.species()),
      );
    this.signal(site, altar ? 'bless' : 'open', altar ? '祭坛已点亮' : '宝箱已开启');
  }
  choose(id: string) {
    const s = this.session;
    if (s?.phase !== 'reward') return false;
    const index = s.offers.findIndex((o) => o.id === id);
    if (index < 0) return false;
    const chosen = s.offers[index];
    if (s.site.kind === 'altar') this.bag.bless(chosen);
    else if (!this.bag.grant(id)) return false;
    s.offers.splice(index, 1);
    if (--s.picks === 0) this.session = undefined;
    this.signal(s.site, 'notice', '获得' + (s.site.kind === 'altar' ? '祝福' : '道具') + '  ·  ' + chosen.name);
    return true;
  }
  finishChallenge(id: number) {
    if (!this.waves.delete(id)) return;
    const site = this.sites.find((s) => s.id === id)!;
    const chest = this.add('freechest', site.x + SITES.challengeOffset, site.z + SITES.challengeOffset);
    this.signal(chest, 'notice', '挑战完成  ·  免费宝箱已出现');
    return chest;
  }
  spawnPortal(x: number, z: number) {
    return this.sites.find((s) => s.kind === 'portal') ?? this.add('portal', x, z);
  }
  collect(x: number, z: number) {
    for (const site of this.sites)
      if (site.kind === 'pickup' && !site.used && Math.hypot(site.x - x, site.z - z) <= site.r) {
        if (site.itemId && this.bag.grant(site.itemId)) {
          site.used = true;
          this.signal(site, 'pickup', '拾取  ·  ' + this.bag.itemName(site.itemId));
        }
      }
  }
  stepPads(
    dt: number,
    feet: { x: number; y: number; z: number; grounded: boolean },
    launch: (p: { x: number; y: number; z: number }) => boolean,
  ) {
    for (const p of this.sites) {
      if (p.kind !== 'shroom') continue;
      p.cooldown = Math.max(0, p.cooldown - dt);
      if (
        !p.cooldown &&
        feet.grounded &&
        p.landing &&
        feet.y <= p.y + PAD.footHeight &&
        Math.hypot(feet.x - p.x, feet.z - p.z) <= p.r &&
        launch(p.landing)
      ) {
        p.cooldown = PAD.cooldown;
        this.signal(p, 'bounce', '蘑菇弹跳');
      }
    }
  }
}
