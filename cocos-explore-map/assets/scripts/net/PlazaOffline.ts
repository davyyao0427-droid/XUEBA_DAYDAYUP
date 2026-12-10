import { MOTOR } from '../core/Constants';
import { TRAINERS, type Trainer } from '../core/Loadout';
import { PLAZA, clampPlaza, plazaDirection, plazaSpawn, type PlazaPlayer } from '../core/PlazaState';
import type { PlazaEvent, PlazaLink, PlazaMovement } from './PlazaLink';

type Repeat = (fn: () => void, ms: number) => () => void;
type Options = { count?: number; showNick?: boolean; random?: () => number; repeat?: Repeat };
type Bot = { player: PlazaPlayer; target: { x: number; z: number } };

const repeatInterval: Repeat = (fn, ms) => {
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
};

const trainers = Object.keys(TRAINERS) as Trainer[];
// Fictitious profile data for the offline room. These species all ship in the companion bundle.
const companions = [174, 129, 130, 147, 151, 160, 172, 182];
const nicknames = ['小禾', '小满', '春雨', '团团', '七七', '阿蓝', '豆苗', '星星', '林林', '知秋',
  '一帆', '小溪', '朵朵', '南南', '圆圆', '点点', '清风', '木木', '安安'];
const visitTicks = 30 * PLAZA.tickHz;
const awayTicks = 2 * PLAZA.tickHz;

export class PlazaOffline implements PlazaLink {
  private readonly emit: (event: PlazaEvent) => void;
  private readonly count: number;
  private readonly showNick: boolean;
  private readonly random: () => number;
  private readonly repeat: Repeat;
  private readonly bots = new Map<number, Bot>();
  private stop?: () => void;
  private tick = 0;
  private visitor = 0;
  private generation = 0;
  private own = plazaSpawn(0);
  private ownChanged = false;

  constructor(emit: (event: PlazaEvent) => void, options: Options = {}) {
    this.emit = emit;
    this.count = options.count ?? 8;
    if (!Number.isInteger(this.count) || this.count < 0 || this.count >= PLAZA.capacity) {
      throw new RangeError('Invalid offline plaza player count');
    }
    this.showNick = options.showNick ?? true;
    this.random = options.random ?? Math.random;
    this.repeat = options.repeat ?? repeatInterval;
  }

  connect() {
    if (this.stop) return;
    this.own = plazaSpawn(0);
    this.ownChanged = false;
    this.tick = 0;
    this.visitor = 0;
    for (let visitor = 1; visitor <= this.count; visitor++) this.addBot(visitor);
    const generation = ++this.generation;
    this.stop = this.repeat(() => {
      if (generation === this.generation) this.advance(generation);
    }, 1000 / PLAZA.tickHz);
    this.emit({ t: 'welcome', room: 'offline', slot: 0, capacity: PLAZA.capacity, hz: PLAZA.tickHz,
      stayMs: 0, showNick: this.showNick, you: { ...this.own }, players: Array.from(this.bots.values(), b => ({ ...b.player })) });
  }

  sendMove(x: number, z: number, d: number, m: number) {
    if (!this.stop) return;
    const next = { x: clampPlaza(Math.round(x)), z: clampPlaza(Math.round(z)), d, m };
    this.ownChanged ||= this.own.x !== next.x || this.own.z !== next.z || this.own.d !== d || this.own.m !== m;
    this.own = next;
    if (next.x !== x || next.z !== z) this.emit({ t: 'fix', x: next.x, z: next.z });
  }

  leave() {
    this.generation++;
    this.stop?.();
    this.stop = undefined;
    this.bots.clear();
  }

  private target() {
    const extent = PLAZA.halfSizeCm * 0.65;
    return { x: Math.round((this.random() * 2 - 1) * extent), z: Math.round((this.random() * 2 - 1) * extent) };
  }

  // The mock occupants have already joined. Spread their reserved seats around the spawn ring.
  private seat(visitor: number) {
    return 1 + Math.floor((visitor - 1) * (PLAZA.capacity - 1) / this.count);
  }

  private addBot(visitor: number) {
    const index = visitor - 1, slot = this.seat(visitor);
    const player: PlazaPlayer = { slot, ...plazaSpawn(slot),
      trainer: trainers[index % trainers.length], skin: (index % 8) < 4 ? 'classic' : 'knight',
      nickname: this.showNick ? nicknames[index] : '', companion: companions[index % companions.length], level: 3 + index % 5 };
    this.bots.set(slot, { player, target: this.target() });
    return { ...player };
  }

  private advance(generation: number) {
    this.tick++;
    if (this.count && this.tick % visitTicks === 0) {
      this.visitor = 1 + Math.floor(this.random() * this.count);
      const slot = this.seat(this.visitor);
      this.bots.delete(slot);
      this.emit({ t: 'left', slot });
    } else if (this.visitor && this.tick % visitTicks === awayTicks) {
      const player = this.addBot(this.visitor);
      this.visitor = 0;
      this.emit({ t: 'join', player });
    }
    if (generation !== this.generation) return;

    const full = this.tick % (2 * PLAZA.tickHz) === 0;
    const players: PlazaMovement[] = [];
    for (const bot of this.bots.values()) {
      const { player, target } = bot;
      const dx = target.x - player.x, dz = target.z - player.z;
      const distance = Math.hypot(dx, dz);
      const previousMoving = player.m;
      if (distance === 0) {
        player.m = 0;
        bot.target = this.target();
      } else {
        const fraction = Math.min(1, (100 * MOTOR.walk / PLAZA.tickHz) / distance);
        player.x = clampPlaza(player.x + Math.round(dx * fraction));
        player.z = clampPlaza(player.z + Math.round(dz * fraction));
        player.d = plazaDirection(dx, dz);
        player.m = 1;
      }
      if (full || player.m || previousMoving) {
        const { slot, x, z, d, m } = player;
        players.push({ slot, x, z, d, m });
      }
    }
    if (full || this.ownChanged) players.push({ slot: 0, ...this.own });
    this.ownChanged = false;
    this.emit({ t: 'snap', tick: this.tick, full, players });
  }
}
