import { balanceItems, percent } from './Balance';
import { BLESSINGS, REWARDS as R } from './Constants';
import type { Pc } from './Pc';

export type Mod = { stat: string; add?: number; mul?: number };
export type IconSlot = { shape: string; color: string; resource?: string };
export type Offer = {
  id: string;
  name: string;
  rarity: number;
  description: string;
  icon: IconSlot;
  mods: Mod[];
};
export type Item = Offer & { max: number };
type StatChange = { add: number; bonus: number; factor: number };

const supplies: Item[] = [
  // Native exhausted-pool rewards, consumed immediately.
  {
    id: 'spring-sip',
    name: '清泉饮',
    rarity: 0,
    get description() { return '回复 ' + percent(R.sipHealing) + ' 生命，满血时获得 ' + R.sipProtection + ' 秒保护'; },
    icon: { shape: 'drop', color: '#84c8be' },
    mods: [],
    max: 1,
  },
  {
    id: 'spring-flask',
    name: '满泉壶',
    rarity: 1,
    get description() { return '回复 ' + percent(R.flaskHealing) + ' 生命，满血时获得 ' + R.flaskProtection + ' 秒保护'; },
    icon: { shape: 'drop', color: '#9fe7be' },
    mods: [],
    max: 1,
  },
  {
    id: 'trail-notes',
    name: '林径笔记',
    rarity: 1,
    get description() { return '获得本级所需经验的 ' + percent(R.notesXp); },
    icon: { shape: 'seal', color: '#e3c581' },
    mods: [],
    max: 1,
  },
];

export class Inventory {
  readonly items: readonly Item[];
  readonly stacks = new Map<string, number>();
  readonly research = new Map<number, number>();
  readonly blessings: Offer[] = [];
  private gear = new Map<string, StatChange>();
  private temporary = new Map<string, StatChange>();
  private definitions: Map<string, Item>;
  hp: number = R.hp;
  gold = R.startGold;
  xp = 0;
  level = 1;
  chestsBought = 0;
  protection = 0;

  constructor(items: readonly Item[]) {
    this.items = balanceItems(items);
    this.definitions = new Map(this.items.map((i) => [i.id, i]));
  }
  itemName(id: string) {
    return this.definitions.get(id)?.name ?? supplies.find((s) => s.id === id)?.name ?? id;
  }
  get maxHp() {
    return Math.round(this.stat('maxHp', R.hp));
  }
  get xpNext() {
    return Math.round(R.xpBase + this.level * R.xpPerLevel + this.level ** R.xpPower);
  } // Native d_().
  get cageCost() {
    return R.cageBase + R.stage * R.cagePerStage;
  }
  stat(key: string, base: number) {
    // Ug adds all flats first, then sums positive percentages within each source group.
    const g = this.gear.get(key),
      t = this.temporary.get(key);
    let value = base + (g?.add ?? 0) + (t?.add ?? 0);
    if (g) value *= (1 + g.bonus) * g.factor;
    if (t) value *= (1 + t.bonus) * t.factor;
    if (key === 'critChance') return Math.min(1, value);
    if (key === 'evasion') return Math.min(R.evasionCap, value);
    if (key === 'attackSpeed') return Math.max(R.attackSpeedFloor, value);
    return value;
  }
  private apply(mods: readonly Mod[], group = this.temporary) {
    const prev = this.maxHp;
    for (const m of mods) {
      const change = group.get(m.stat) ?? { add: 0, bonus: 0, factor: 1 };
      change.add += m.add ?? 0;
      if (m.mul !== undefined && m.mul < 1) change.factor *= m.mul;
      else if (m.mul !== undefined) change.bonus += m.mul - 1;
      group.set(m.stat, change);
    }
    this.hp = Math.min(this.maxHp, this.hp + Math.max(0, this.maxHp - prev));
  }
  grant(id: string) {
    if (supplies.some((s) => s.id === id)) {
      if (id === 'trail-notes') this.addXp(Math.max(1, this.xpNext * R.notesXp));
      else if (this.hp < this.maxHp)
        this.hp = Math.min(
          this.maxHp,
          this.hp + this.maxHp * (id === 'spring-sip' ? R.sipHealing : R.flaskHealing) * this.stat('healing', 1),
        );
      else this.protection += id === 'spring-sip' ? R.sipProtection : R.flaskProtection;
      return true;
    }
    const item = this.definitions.get(id),
      count = this.stacks.get(id) ?? 0;
    if (!item || count >= item.max) return false;
    this.stacks.set(id, count + 1);
    this.apply(item.mods, this.gear);
    return true;
  }
  bless(offer: Offer) {
    this.blessings.push(offer);
    this.apply(offer.mods);
  }
  healBerry() {
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + this.maxHp * R.berry * this.stat('healing', 1));
    return this.hp - before;
  }
  advance(dt: number) {
    this.protection = Math.max(0, this.protection - dt);
    this.hp = Math.min(this.maxHp, this.hp + dt * this.stat('regen', 0));
  }
  addXp(base: number) {
    this.xp += base * this.stat('xpGain', 1);
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level++;
    }
  }
  release(no: number) {
    if (this.gold < this.cageCost) return false;
    this.gold -= this.cageCost;
    this.research.set(no, (this.research.get(no) ?? 0) + R.research);
    this.addXp(this.xpNext * R.cageXp);
    return true;
  }
  rockGold(random: number) {
    // Native tx(chestsBought) and educationRockReward, with the approved coin credit.
    const n = this.chestsBought;
    let step = R.priceStep * n;
    for (const [threshold, start, perChest] of R.priceBands) if (n > threshold) step += perChest * (n - start);
    const price =
      R.chestBase *
      (R.priceGrowth ** n + step / R.priceDivisor) *
      R.priceLateGrowth ** Math.max(0, n - R.priceLateStart);
    const base = Math.round(
      (R.rockMin + random * (R.rockMax - R.rockMin)) * Math.max(R.stage, price / R.rockPriceUnit),
    );
    const coins = Math.round(base * this.stat('gold', 1));
    this.gold += coins;
    return coins;
  }
  greed() {
    this.apply([
      { stat: 'difficulty', mul: R.greedDifficulty },
      { stat: 'xpGain', mul: R.greedBonus },
      { stat: 'gold', mul: R.greedBonus },
    ]);
  }
  curse() {
    this.apply([
      { stat: 'difficulty', mul: R.curseDifficulty },
      { stat: 'enemyAmount', mul: R.curseEnemies },
    ]);
  }
  ambush() {
    this.apply([{ stat: 'difficulty', mul: R.chestDifficulty }]);
  }
  private rarity(rng: Pc, min: number, bonus: number, available: number[]) {
    // Native _y(): higher rarities enter the pool as level and luck increase.
    const luck = Math.max(0, this.stat('luck', 0) + bonus),
      a = luck / 100,
      rank = this.level + luck / R.luckLevelDivisor;
    const ramp = (lo: number, hi: number) => Math.max(0, Math.min(1, (rank - lo) / (hi - lo)));
    const [common, green, ...higher] = R.rarityWeights;
    const weights = [
      common / (1 + a),
      green * (1 + 0.5 * a),
      ...higher.map(
        (w, i) => w * (1 + a) ** (i + 2) * ramp(...(R.rarityLevelGates[i] as readonly [number, number])),
      ),
    ];
    let roll = rng.next() * available.reduce((sum, r) => sum + (r >= min ? weights[r] : 0), 0);
    for (const r of available) if (r >= min && weights[r] > 0 && (roll -= weights[r]) <= 0) return r;
    return available.find((r) => r >= min) ?? available[available.length - 1];
  }
  itemOffers(rng: Pc, min = 0, count: number = R.offers) {
    const pool = this.items.filter((i) => (this.stacks.get(i.id) ?? 0) < i.max);
    const offers: Item[] = [];
    while (pool.length && offers.length < count) {
      const levels = Array.from(new Set(pool.map((i) => i.rarity))).sort();
      const tier = this.rarity(rng, min, R.chestLuck, levels);
      const eligible = pool.filter((i) => i.rarity === tier);
      const item = eligible[Math.floor(rng.next() * eligible.length)];
      offers.push(item);
      pool.splice(pool.indexOf(item), 1);
    }
    if (offers.length < count) offers.push(...supplies.slice(0, count - offers.length));
    return offers;
  }
  blessingOffers(rng: Pc, tier: number): Offer[] {
    const pool = [...BLESSINGS],
      offers: Offer[] = [];
    const count = tier === 3 ? R.goldOffers : R.offers;
    while (offers.length < count) {
      const [stat, name, label, amount, multiply] = pool.splice(Math.floor(rng.next() * pool.length), 1)[0];
      const rarity = this.rarity(rng, tier, 0, [0, 1, 2, 3, 4]),
        n = amount * R.blessingScale[rarity];
      const percent = multiply || stat === 'critChance';
      offers.push({
        id: 'blessing-' + stat,
        name,
        rarity,
        description: label + ' +' + Number((percent ? n * 100 : n).toFixed(2)) + (percent ? '%' : ''),
        icon: { shape: 'seal', color: R.rarityColors[rarity] },
        mods: [multiply ? { stat, mul: 1 + n } : { stat, add: n }],
      });
    }
    return offers;
  }
}
