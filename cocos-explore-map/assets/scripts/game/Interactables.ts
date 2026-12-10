import { _decorator, Component, director, KeyCode } from 'cc';
import type { CombatUpgrade } from '../core/Combat';
import { InteractionRun, type Effect } from '../core/InteractionRun';
import { type Kind, type Site } from '../core/Interactables';
import { type Inventory } from '../core/Inventory';
import { Pc } from '../core/Pc';
import type { PlayerMotor } from '../core/PlayerMotor';
import type { QuizProvider } from '../core/QuizProvider';
import type { FunForest, ForestNavigation } from './FunForest';
import { FunPanels, type FunArt } from './FunPanels';
import { InputState } from './InputState';
import { AudioBus } from './AudioBus';
import { InteractionUI, type InterfaceSetup } from './InteractionUI';
import { InteractionView } from './InteractionView';

const { ccclass, executionOrder } = _decorator;
const siteSound = {
  open: 'chest', smash: 'boom', heal: 'heal', release: 'caught', bless: 'power',
  wave: 'encounter', pickup: 'coin', bounce: 'jump', notice: null,
} as const;
const names: Record<Kind, string> = {
  chest: '打开木宝箱',
  freechest: '打开免费宝箱',
  cursedchest: '打开诅咒宝箱',
  altar: '触碰祭坛',
  greed: '接受贪婪契约',
  cursed: '接受诅咒',
  challenge: '开启挑战',
  rock: '砸开金纹石',
  cage: '释放精灵',
  berry: '采食浆果',
  boss: '唤醒守护者',
  shroom: '弹跳蘑菇',
  portal: '进入传送门',
  pickup: '拾取道具',
};

@ccclass('Interactables')
@executionOrder(15)
export class Interactables extends Component {
  run!: InteractionRun;
  fun?: FunForest;
  private funPanels?: FunPanels;
  private plazaPreview?: ForestNavigation;
  private funWords?: Record<string, string>;
  private readonly soundedSlots = new Set<number>();
  private hostBack = () => {
    if (this.controls.paused) this.pauseBack();
    else if (this.fun?.page?.kind === 'settlement') this.fun.leave(this.fun.page.result.won === null ? 'exit' : 'normal');
    else if (!this.controls.modal) this.controls.setPaused(true);
  };
  private get nativeWindow() { return globalThis as typeof globalThis & { xuebaForestBack?: () => void }; }
  private controls!: InputState;
  private motor!: PlayerMotor;
  private view!: InteractionView;
  private ui!: InteractionUI;
  private roster!: Map<number, string>;
  private sounds!: AudioBus;
  private settingsOpen = false;
  private selections: number[] = [];
  private feedback = '';
  private bagOpen = false;
  private bagPage = 0;
  private rewardDelay = 0;
  private upgrade?: { skill: string; level: number; offers: CombatUpgrade[]; choose: (card: CombatUpgrade) => void };
  private result?: { won: boolean; seconds: number; kills: number };

  offerLevel(skill: string, level: number, offers: CombatUpgrade[], choose: (card: CombatUpgrade) => void) {
    if (this.controls.blocked) return false;
    this.upgrade = { skill, level, offers, choose };
    this.sounds.play('levelUp');
    this.redraw();
    return true;
  }
  endCombat(won: boolean, seconds: number, kills: number) {
    if (this.result) return;
    this.result = { won, seconds, kills };
    if (this.fun) void this.fun.finish(won, seconds);
    this.sounds.play(won ? 'victory' : 'defeat');
    this.sounds.setScene('menu');
    this.ui.hud.setVisible(false);
    this.redraw();
  }
  guardDefeated() {
    if (!this.fun) return;
    if (this.fun.offline) this.combatNotice(this.funWords!.offline);
    else this.fun.guardDefeated();
  }
  bossStart() { this.sounds.setScene('boss'); this.sounds.play('bossStart'); }
  endIntro() { this.sounds.endIntro(); }
  combatNotice(message: string) {
    this.ui.hud.toast(message);
  }

  init(
    sites: Site[],
    bag: Inventory,
    provider: QuizProvider,
    roster: Map<number, string>,
    seed: number,
    height: (x: number, z: number) => number,
    motor: PlayerMotor,
    controls: InputState,
    view: InteractionView,
    ui: InteractionUI,
    setup: InterfaceSetup,
    embedded?: { flow: FunForest; art: FunArt; elapsed: () => number },
  ) {
    this.controls = controls;
    this.plazaPreview = setup.plazaPreview;
    this.motor = motor;
    this.view = view;
    this.ui = ui;
    this.roster = roster;
    this.sounds = setup.audio;
    this.run = new InteractionRun(sites, bag, provider, Array.from(roster.keys()), new Pc(seed), height, {
      battle: (event) => controls.node.emit('forest-battle', event),
      effect: (s, t, m) => this.effect(s, t, m),
    });
    if (embedded) {
      this.fun = embedded.flow;
      this.funWords = embedded.art.words;
      setup.quit = () => {
        if (!this.fun) return;
        this.controls.setPaused(false);
        if (this.fun.page && ['waiting', 'retry', 'finishing', 'finishRetry'].includes(this.fun.page.kind)) {
          void this.fun.abandon();
          return;
        }
        if (this.fun.page?.kind === 'denied') this.fun.leave('exit');
        else void this.fun.finish(null, embedded.elapsed());
      };
    }
    ui.init({
      option: (i) => this.option(i),
      back: () => this.back(),
      bag: () => this.openBag(),
      resume: () => controls.setPaused(false),
      settings: (open) => {
        this.settingsOpen = open;
        this.sounds.play('click');
        this.redraw();
      },
      reset: () => {
        this.selections = [];
        this.redraw();
      },
      page: (delta) => {
        const size = bag.stacks.size + bag.blessings.length + bag.research.size;
        this.bagPage = Math.max(0, Math.min(Math.ceil(size / 5) - 1, this.bagPage + delta));
        this.redraw();
      },
    }, setup);
    if (embedded) {
      this.funPanels = new FunPanels(ui.modals, embedded.flow, embedded.art);
      this.nativeWindow.xuebaForestBack = this.hostBack;
      this.redraw();
    }
    controls.node.on('pause-changed', this.pauseChanged, this);
    controls.node.on('pause-back', this.pauseBack, this);
    controls.node.on('interact', this.interact, this);
    controls.node.on('inventory', this.openBag, this);
    controls.node.on('interface-key', this.key, this);
    controls.node.on('forest-challenge-cleared', this.clearChallenge, this);
    controls.node.on('forest-spawn-portal', this.placePortal, this);
    this.view.tick(0, this.run.sites, motor.x, motor.z);
  }
  private pauseChanged() {
    this.settingsOpen = false;
    this.sounds.play('click');
    this.redraw();
  }
  private pauseBack() {
    if (this.settingsOpen) {
      this.settingsOpen = false;
      this.redraw();
    } else this.controls.setPaused(false);
  }
  private clearChallenge(id: number) {
    this.run.finishChallenge(id);
  }
  private placePortal(x: number, z: number) {
    this.run.spawnPortal(x, z);
  }
  private effect(site: Site, type: Effect, text: string) {
    this.view.play(site, type);
    const sound = type === 'release' && this.fun ? 'chest' : siteSound[type];
    if (sound) this.sounds.play(sound);
    if (type === 'release' && site.species !== undefined) {
      if (this.fun) {
        const target = this.fun.cages.get(site.id);
        if (this.fun.offline) this.combatNotice(this.funWords!.offline);
        else if (target) this.fun.offer(target);
        return;
      }
      this.sounds.companionVoice.play(site.species);
    }
    if (type === 'notice' && !site.used && (site.kind === 'altar' || site.kind === 'cage')) this.sounds.play('deny');
    if (type === 'smash') this.sounds.play('coin');
    this.combatNotice(type === 'release' ? '已释放' + this.roster.get(site.species!) + '  ·  ' + text : text);
    if (type === 'open') this.rewardDelay = 0.68;
  }
  private async interact() {
    const at = this.run.nearest(this.motor.x, this.motor.z);
    if (this.controls.blocked || !at) return;
    this.controls.consumeInteract();
    if (this.fun && !this.fun.offline) {
      const needsGuard = at.kind === 'portal' && this.fun.interceptPortal();
      const earlyCage = at.kind === 'cage' && this.fun.cages.has(at.id) && !this.fun.session.canThrow;
      if (needsGuard || earlyCage) {
        if (!this.fun.session.canThrow)
          this.combatNotice(this.funWords!.early.replace('{n}', String(Math.ceil(this.fun.session.remainingMs / 1000))));
        return;
      }
    }
    this.selections = [];
    this.feedback = '';
    const pending = this.run.interact(this.motor.x, this.motor.z);
    this.redraw();
    try {
      await pending;
    } catch (error) {
      if (!this.isValid) return;
      this.combatNotice('题库读取失败，请再次互动');
      console.error(error);
    }
    if (this.isValid) this.redraw();
  }
  private openBag() {
    if (this.controls.paused || this.controls.cinematic || this.run.session || this.upgrade || this.result) return;
    this.bagOpen = !this.bagOpen;
    this.sounds.play('click');
    this.bagPage = 0;
    this.redraw();
  }
  private back() {
    if (this.run.session?.phase === 'reward' || this.upgrade || this.result) return;
    this.bagOpen = false;
    this.run.cancelQuiz();
    this.selections = [];
    this.redraw();
  }
  private key(code: KeyCode) {
    if (code === KeyCode.ESCAPE || (code === KeyCode.KEY_B && this.bagOpen)) this.back();
    if (code >= KeyCode.DIGIT_1 && code <= KeyCode.DIGIT_4) this.option(code - KeyCode.DIGIT_1);
  }
  private option(index: number) {
    if (this.result) return;
    if (this.upgrade) {
      const { choose, offers } = this.upgrade;
      if (!offers[index]) return;
      this.upgrade = undefined;
      this.sounds.play('power');
      choose(offers[index]);
      this.redraw();
      return;
    }
    if (this.rewardDelay > 0) return;
    const s = this.run.session;
    if (s?.phase === 'quiz') {
      const q = s.queue.current;
      if (index < 0 || index >= q.options.length || this.selections.includes(index)) return;
      this.selections.push(index);
      if (q.type === 'choice' || this.selections.length === q.options.length) {
        const correct = this.run.answer(this.selections);
        this.selections = [];
        this.feedback = correct ? '回答正确' : '这道题稍后再试';
        this.sounds.play(correct ? 'bell' : 'deny');
      }
    } else if (s?.phase === 'reward' && s.offers[index] && this.run.choose(s.offers[index].id))
      this.sounds.play('pop');
    this.redraw();
  }
  redraw() {
    const s = this.run.session;
    this.controls.setModal(this.bagOpen || !!s || !!this.upgrade || !!this.result || !!this.fun?.page);
    const panels = this.ui.modals;
    const page = this.fun?.page;
    if (page?.kind === 'result' && !this.soundedSlots.has(page.target.slot)) {
      this.soundedSlots.add(page.target.slot);
      this.sounds.play(page.receipt.hit ? 'caught' : 'deny');
      if (page.receipt.hit) this.sounds.companionVoice.play(page.target.cardNo);
    }
    if (this.fun?.page && (!this.controls.paused || !!this.result)) this.funPanels!.draw();
    else if (this.result) panels.settlement(this.result, this.run.bag,
      this.plazaPreview?.replay ?? (() => director.loadScene('Explore')), this.plazaPreview?.plaza);
    else if (this.controls.paused && this.settingsOpen) panels.settings(this.ui.settings);
    else if (this.controls.paused) panels.pause(this.ui.companionName, this.run.bag);
    else if (this.upgrade) panels.levelUp(this.upgrade.skill, this.upgrade.level, this.upgrade.offers);
    else if (this.bagOpen) panels.inventory(this.run.bag, this.bagPage, this.roster);
    else if (s?.phase === 'quiz') panels.quiz(this.run, this.selections, this.feedback);
    else if (s?.phase === 'reward' && this.rewardDelay <= 0) panels.reward(this.run);
    else panels.clear();
  }
  protected update(dt: number) {
    if (!this.run) return;
    const { motor, run } = this;
    if (!this.controls.paused) {
      if (!this.controls.blocked) this.fun?.offerGuard();
      this.view.tick(dt, run.sites, motor.x, motor.z);
      if (!this.controls.blocked) {
        run.bag.advance(dt);
        run.collect(motor.x, motor.z);
        run.stepPads(dt, motor, (p) => motor.launch(p));
      }
      if (this.rewardDelay > 0) {
        this.rewardDelay -= dt;
        if (this.rewardDelay <= 0) this.redraw();
      }
    }
    const p = run.nearest(motor.x, motor.z);
    let prompt = p ? names[p.kind] : '';
    if (p?.kind === 'altar') prompt = p.tier + ' 级祭坛';
    if (p?.kind === 'cage')
      prompt = '释放' + this.roster.get(p.species!) + '  ·  ' + run.bag.cageCost + ' 金币';
    if (p?.kind === 'cage' && this.fun) {
      prompt = this.fun.offline ? this.funWords!.offline : this.funWords!.unlock + ' · ' + run.bag.cageCost + ' ' + this.funWords!.coins;
    }
    this.ui.hud.status(run.bag, prompt, this.controls.blocked, this.controls.paused || this.controls.modal ? 0 : dt, dt);
  }
  protected onDestroy() {
    this.fun?.dispose();
    if (this.nativeWindow.xuebaForestBack === this.hostBack) delete this.nativeWindow.xuebaForestBack;
    this.controls?.node.targetOff(this);
  }
}
