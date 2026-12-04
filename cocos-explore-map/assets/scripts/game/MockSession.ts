import { LOADOUT } from '../core/Constants';
import { TRAINERS, parseLoadout, type Selection, type Trainer } from '../core/Loadout';
import type { PlayerMotor } from '../core/PlayerMotor';
import type { BossController } from './BossController';
import type { EnemyController } from './EnemyController';
import type { InputState } from './InputState';

type Patch = { trainer?: Trainer; knight?: boolean; sprite?: number };
type SpawnKind = 'wild' | 'elite' | 'boss' | number;
type MockTools = {
  state(): ReturnType<BossController['snapshot']> & { loadout: Selection; enemies: number };
  setTime(seconds: number): void;
  teleport(x: number, z: number): void;
  press(code: string, ms?: number): Promise<void>;
  spawn(kind?: SpawnKind): boolean;
  loadout(patch: Patch): Promise<boolean>;
};
type Setup = {
  selection: Selection; roster: Map<number, string>; controls: InputState; motor: PlayerMotor;
  battle: EnemyController; boss: BossController;
  prepare(next: Selection, previous: Selection): Promise<() => void>;
  notice(message: string): void;
};

/** Owned by one mock scene. Load assets before changing any of the live actors or HUD. */
export class MockSession {
  private selected: Selection;
  private revision = 0;
  private dialog?: HTMLDialogElement;
  private readonly canvas = document.querySelector<HTMLCanvasElement>('#GameCanvas')!;
  private readonly api: MockTools;
  private readonly page = window as Window & { __explore?: MockTools };

  constructor(private setup: Setup) {
    this.selected = setup.selection;
    const { motor, battle, boss, controls } = setup, world = battle.world;
    this.api = {
      state: () => ({ ...boss.snapshot(), loadout: { ...this.selected }, enemies: world.count }),
      setTime: (seconds: number) => {
        if (world.boss.state === 'exploring' && Number.isFinite(seconds)) world.director.seekTime(seconds);
      },
      teleport: (x: number, z: number) => {
        if (!controls.blocked && Number.isFinite(x) && Number.isFinite(z)) motor.teleport(x, z);
      },
      press: async (code: string, ms = 80) => {
        if (!Number.isFinite(ms) || ms < 0 || this.dialog?.open) return;
        const send = (type: string) => this.canvas.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
        send('keydown');
        await new Promise(resolve => window.setTimeout(resolve, ms));
        if (this.page.__explore === this.api) send('keyup');
      },
      spawn: (kind: SpawnKind = 'wild') => {
        if (controls.blocked) return false;
        if (kind === 'boss') return world.wakeBoss(motor);
        const no = typeof kind === 'number' ? kind : world.director.cards[0].no;
        if (!setup.roster.has(no) || (typeof kind !== 'number' && kind !== 'elite' && kind !== 'wild')) return false;
        return world.ambientSpawn(no, motor, kind === 'elite');
      },
      loadout: (patch: Patch) => this.change(patch),
    };
    this.page.__explore = this.api;
    window.addEventListener('keydown', this.onTab, true);
  }

  private async change(patch: Patch) {
    const { roster, controls } = this.setup;
    if (this.page.__explore !== this.api || (controls.blocked && !this.dialog?.open)) return false;
    const ticket = ++this.revision;
    const { trainer = this.selected.trainer, knight = this.selected.skin === 'knight', sprite = this.selected.companion } = patch;
    const { selection, warning } = parseLoadout({
      version: LOADOUT.version, trainer: { id: trainer, ownedSkins: knight ? ['classic', 'knight'] : ['classic'] }, companion: { no: sprite },
    }, roster);
    const commit = await this.setup.prepare(selection, this.selected);
    if (ticket !== this.revision || (controls.blocked && !this.dialog?.open)) return false;
    commit();
    this.selected = selection;
    const url = new URL(location.href);
    url.searchParams.set('trainer', selection.trainer);
    url.searchParams.set('knight', selection.skin === 'knight' ? '1' : '0');
    url.searchParams.set('sprite', String(selection.companion));
    // Some embedded pages restrict history updates. The live selection has already been applied.
    try { history.replaceState(history.state, '', url); } catch {}
    if (warning) { console.warn(warning); this.setup.notice(warning); }
    return true;
  }

  private onTab = (event: KeyboardEvent) => {
    if (event.code !== 'Tab' || event.repeat || this.dialog?.open || this.setup.controls.blocked) return;
    if (event.target !== this.canvas && event.target !== document.body) return;
    event.preventDefault();
    event.stopPropagation();
    this.open();
  };

  private open() {
    const dialog = document.createElement('dialog');
    this.dialog = dialog;
    dialog.id = 'explore-loadout';
    dialog.setAttribute('aria-labelledby', 'explore-loadout-title');
    dialog.innerHTML = `
      <style>
        #explore-loadout { width: min(360px, 80vw); padding: 24px; border: 2px solid white; border-radius: 16px;
          background: #fffdf9; color: #2a2440; text-align: left; box-shadow: 0 8px 28px #21183942;
          font: 16px/1.5 "PingFang SC", "Microsoft YaHei", sans-serif }
        #explore-loadout::backdrop { background: #21183980 }
        #explore-loadout h2 { font-size: 20px; margin: 0 0 14px }
        #explore-loadout select, #explore-loadout button { font: inherit; color: inherit; background: white;
          padding: 5px 9px; border: 1px solid #b7aec9; border-radius: 7px }
        #explore-loadout select { width: 100% }
        #explore-loadout .row { display: flex; gap: 7px; margin: 4px 0 12px }
        #explore-loadout .actions { justify-content: flex-end; margin: 18px 0 0 }
        #explore-loadout button[type=submit] { background: #4a4068; color: white }
      </style>
      <form>
        <h2 id="explore-loadout-title">测试面板</h2>
        <label>训练家<select name="trainer"></select></label>
        <p><label><input type="checkbox" name="knight"> 已获得骑士装</label></p>
        <label for="explore-companion">伙伴精灵</label>
        <div class="row"><button type="button" name="prev" aria-label="上一只">‹</button>
          <select id="explore-companion" name="sprite"></select>
          <button type="button" name="next" aria-label="下一只">›</button></div>
        <output role="status"></output>
        <div class="row actions"><button type="button" name="cancel">取消</button><button type="submit">应用选择</button></div>
      </form>`;
    const form = dialog.querySelector('form')!;
    const trainer = form.elements.namedItem('trainer') as HTMLSelectElement;
    const sprite = form.elements.namedItem('sprite') as HTMLSelectElement;
    const knight = form.elements.namedItem('knight') as HTMLInputElement;
    for (const [id, name] of Object.entries(TRAINERS)) trainer.add(new Option(name, id));
    for (const [no, name] of this.setup.roster) sprite.add(new Option(no + ' · ' + name, String(no)));
    trainer.value = this.selected.trainer;
    knight.checked = this.selected.skin === 'knight';
    sprite.value = String(this.selected.companion);
    for (const [name, step] of [['prev', -1], ['next', 1]] as const) {
      (form.elements.namedItem(name) as HTMLButtonElement).onclick = () => {
        sprite.selectedIndex = (sprite.selectedIndex + step + sprite.length) % sprite.length;
      };
    }
    (form.elements.namedItem('cancel') as HTMLButtonElement).onclick = () => this.close();
    dialog.oncancel = e => { e.preventDefault(); this.close(); };
    form.onsubmit = async e => {
      e.preventDefault();
      const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
      submit.disabled = true;
      const status = form.querySelector('output')!;
      status.value = '正在载入搭档…';
      try {
        if (await this.change({ trainer: trainer.value as Trainer, knight: knight.checked, sprite: Number(sprite.value) })) this.close();
      } catch (error) {
        console.warn('搭档载入失败', error);
        status.value = '载入失败，请重试';
      } finally { submit.disabled = false; }
    };
    this.setup.controls.setModal(true);
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  private close() {
    this.revision++;
    this.dialog?.remove();
    this.dialog = undefined;
    this.setup.controls.setModal(false);
    this.canvas.focus();
  }

  dispose() {
    this.revision++;
    window.removeEventListener('keydown', this.onTab, true);
    this.dialog?.remove();
    if (this.page.__explore === this.api) delete this.page.__explore;
  }
}
