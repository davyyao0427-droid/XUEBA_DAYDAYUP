import { _decorator, Camera, Component, game, Game, isValid, JsonAsset, Node } from 'cc';
import { PlazaState, type PlazaPlayer } from '../core/PlazaState';
import { forestFirstFrame, forestHost } from '../net/AndroidForest';
import type { ForestLaunch } from '../net/ForestBridge';
import { initialLoadout } from '../net/LoadoutClient';
import { PlazaApi } from '../net/PlazaApi';
import type { PlazaEvent } from '../net/PlazaLink';
import { PlazaOffline } from '../net/PlazaOffline';
import { PlazaActors } from './PlazaActors';
import { joinPlaza, PlazaConnection } from './PlazaConnection';
import { PlazaMatch } from './PlazaMatch';
import type { PlazaAction, PlazaLimit } from './PlazaDialog';
import { PlazaUI } from './PlazaUI';
import { PlazaWorld } from './PlazaWorld';
import { load, loadBundle } from './SceneAssets';
import type { InputState } from './InputState';
import { mobileQuality } from './ForestQuality';

const { ccclass } = _decorator;

@ccclass('PlazaFlow')
export class PlazaFlow extends Component {
  readonly state = new PlazaState();
  private world!: PlazaWorld;
  private actors?: PlazaActors;
  private ui!: PlazaUI;
  private connection?: PlazaConnection;
  private self?: PlazaPlayer;
  private capacity = 0;
  private showNick = true;
  private ready = false;
  private firstFrame = false;
  private frozenAt?: number;
  private match?: PlazaMatch;

  async open(world: PlazaWorld, controls: InputState, camera: Camera, params: ForestLaunch | undefined,
    preview: URLSearchParams | null, tier: ForestLaunch['deviceTier'], openForest: (matched: boolean) => void,
    matchDenied?: PlazaLimit, fromPreparation = false) {
    this.world = world;
    const [strings, catalog] = await Promise.all([load('fun/strings.zh', JsonAsset),
      loadBundle('companions').then(bundle => load('catalog', JsonAsset, bundle))]);
    if (!isValid(this, true)) return;
    const words = strings.json as Record<string,string>;
    const roster = new Set((catalog.json!.companions as { no: number }[]).map(row => row.no));
    const choice = await initialLoadout(roster);
    if (!isValid(this, true)) return;
    const canvas = new Node('PlazaCanvas');
    this.node.addChild(canvas);
    this.ui = canvas.addComponent(PlazaUI);
    this.match = new PlazaMatch(
      () => {
        this.connection?.match(1 + this.state.players.size);
        this.ui.showDialog('matching');
      },
      () => this.connection?.dispose('match'),
      () => openForest(true),
      (ms, done) => { this.scheduleOnce(done, ms / 1000); return () => this.unschedule(done); },
    );
    const action = (value: PlazaAction) => {
      if (value === 'match' && this.connection?.movementLink) this.match?.start();
      else if (value === 'retry' || value === 'reenter' || value === 'dismiss') this.connection?.start();
      else if (value === 'startForest') {
        this.connection?.skip();
        this.connection?.dispose();
        openForest(false);
      }
      else if (value === 'return') {
        this.connection?.dispose('return');
        if (forestHost) forestHost.quitGame('exit', null);
        else if (preview) window.history.back();
      }
    };
    this.ui.init(controls, words, params, action);
    this.actors = new PlazaActors(this.node, this.ui.nameplates, camera, world.collision, mobileQuality(tier).shadow, words);
    this.self = { ...world.pose, ...choice.selection, slot: 0, level: params?.activeSprite.level ?? 3, nickname: '' };

    const api = params && forestHost ? new PlazaApi(params, forestHost.refreshSession) : undefined;
    this.connection = new PlazaConnection(async (room, emit) => {
      if (api) return joinPlaza(api, room, emit);
      if (preview) return new PlazaOffline(emit, {
        count: preview.get('bots') === '19' ? 19 : undefined, showNick: preview.get('showNick') !== '0',
      });
      throw new Error('Missing plaza launch');
    }, {
      reportEvent: forestHost?.reportEvent,
      room: event => this.receive(event),
      mode: mode => {
        if (mode === 'closed') return;
        this.match?.cancel();
        this.ui.hideDialog();
        this.ui.setStatus(mode === 'reconnecting' ? 'plazaReconnecting' : mode === 'draining' ? 'plazaDraining' : undefined);
        if (mode === 'online') this.frozenAt = undefined;
        else this.frozenAt ??= performance.now();
        controls.setModal(mode === 'entering' || mode === 'dialog' || mode === 'away');
      },
      dialog: (kind, reason) => { this.ui.showDialog(kind, reason); this.present(); },
      timeWarning: () => this.ui.setStatus('plazaTimeWarning'),
    });
    game.on(Game.EVENT_HIDE, this.hide, this);
    game.on(Game.EVENT_SHOW, this.foreground, this);
    if (matchDenied) {
      this.ui.showDialog('matchDenied', matchDenied);
      this.present();
    } else this.connection.start(fromPreparation);
    if (game.isPaused()) this.hide();
    if (api) void api.backgroundLeaveSeconds().then(s => this.connection?.setBackgroundSeconds(s)).catch(() => {
      // Older config responses and the local fake endpoint use the 30-second default.
    });
  }

  private hide() { this.connection?.hide(); }
  private foreground() { this.connection?.foreground(); }
  private present() {
    if (!this.firstFrame) { this.firstFrame = true; forestFirstFrame(); }
  }

  private receive(event: PlazaEvent) {
    if (!this.self) return;
    const now = performance.now();
    switch (event.t) {
      case 'welcome':
        this.actors?.resetSeats();
        this.state.clear();
        this.capacity = event.capacity;
        this.showNick = event.showNick;
        this.self.slot = event.slot;
        this.world.spawn(event.you);
        for (const player of event.players) this.state.join(player, now);
        this.ready = true;
        this.present();
        break;
      case 'join': this.state.join(event.player, now); break;
      case 'left': this.state.leave(event.slot); break;
      case 'snap':
        for (const player of event.players) this.state.sample(player.slot, player, now);
        return;
      case 'fix': this.world.correct(event.x, event.z); return;
      default: return;
    }
    this.ui.setCount(1 + this.state.players.size, this.capacity);
  }

  protected update(dt: number) {
    if (!this.ready || !this.self) return;
    const now = performance.now();
    const link = this.connection?.movementLink;
    if (link) {
      const move = this.world.nextMove(now);
      if (move) link.sendMove(move.x, move.z, move.d, move.m);
    }
    Object.assign(this.self, this.world.pose);
    this.actors?.draw(dt, this.frozenAt ?? now, this.world.yaw, this.self, this.state, this.showNick, this.frozenAt !== undefined);
  }

  protected onDestroy() {
    game.off(Game.EVENT_HIDE, this.hide, this);
    game.off(Game.EVENT_SHOW, this.foreground, this);
    this.match?.cancel();
    this.ready = false;
    this.connection?.dispose();
    this.connection = undefined;
    this.state.clear();
    this.actors?.dispose();
  }
}
