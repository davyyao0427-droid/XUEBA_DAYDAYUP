import { Color, Graphics, Label, Node, Sprite, SpriteFrame, tween, Vec3 } from 'cc';
import type { BallKind, Encounter } from '../net/FunSession';
import { click, element, label, plate } from './ForestUI';
import { settlementChoices, type FunForest, type FunPage } from './FunForest';
import type { Modals } from './Modals';

const ballKinds: BallKind[] = ['normal', 'advanced', 'master'];
export type FunArt = {
  words: Record<string, string>;
  colors: Record<string, string>;
  portraits: Map<number, SpriteFrame>;
  balls: Record<BallKind, SpriteFrame>;
  partner: number; roster: ReadonlyMap<number, string>;
};

export class FunPanels {
  private previous?: FunPage;
  constructor(private modals: Modals, private flow: FunForest, private art: FunArt) {}
  private text(key: string) { return this.art.words[key]; }
  private title(n: Node, text: string, x: number, y: number, w: number) {
    const title = label(n, text, x, y, w, 31, this.art.colors.text);
    title.isBold = true;
    title.enableOutline = true;
    title.outlineColor = new Color(this.art.colors.surface);
    title.outlineWidth = 3;
  }
  private image(n: Node, name: string, frame: SpriteFrame | undefined, x: number, y: number, size: number) {
    const node = element(n, name, x, y, size, size);
    if (frame) {
      const sprite = node.addComponent(Sprite);
      sprite.sizeMode = Sprite.SizeMode.CUSTOM;
      sprite.spriteFrame = frame;
    }
    return node;
  }
  private action(n: Node, id: string, caption: string, x: number, y: number, w: number, act: () => void, secondary = false) {
    const c = this.art.colors;
    const button = plate(n, id, x, y, w, 46, secondary ? c.surface : c.accent, secondary ? c.primary : c.raritySSR);
    label(button, caption, 0, 0, w - 8, 17, c.text).isBold = true;
    click(button, act);
  }
  private name(no: number) { return this.flow.session.card(no)?.name ?? this.art.roster.get(no) ?? String(no); }
  private badge(n: Node, text: string, x: number, y: number, w: number, fill: string, size = 14) {
    const chip = plate(n, 'Badge', x, y, w, size + 9, fill);
    label(chip, text, 0, 0, w - 4, size, this.art.colors.text).isBold = true;
  }
  private pity(n: Node, no: number, y: number) {
    const s = this.flow.session, count = s.card(no)?.pityMisses ?? 0, limit = s.pityThreshold;
    const left = Math.max(0, limit - count), c = this.art.colors;
    const card = plate(n, 'PityProgress', 0, y, 394, 45, c.surface);
    label(card, left ? this.text('pityRemaining').replace('{n}', String(left)) : this.text('guarantee'), 0, 8, 370, 15, c.text).isBold = true;
    plate(card, 'Track', 0, -11, 330, 5, c.background);
    if (count > 0 && limit > 0) {
      const w = Math.max(5, 330 * Math.min(1, count / limit));
      plate(card, 'Progress', -165 + w / 2, -11, w, 5, c.accent);
    }
  }
  private stage(n: Node, target: Encounter, y: number, size: number, sparks: boolean) {
    const c = this.art.colors;
    const disc = element(n, 'Light', 0, y - size * .31, 190, 40);
    const g = disc.addComponent(Graphics);
    g.fillColor = new Color(c.accent + '52'); g.ellipse(0, 0, size * .83, 18); g.fill();
    g.fillColor = new Color(c.accent); g.ellipse(0, 0, size * .62, 10); g.fill();
    if (sparks) {
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6, x = Math.cos(a) * (size * .7 + i % 3 * 10), yy = Math.sin(a) * size * .45 + size * .25;
        g.fillColor = new Color(i % 3 ? c.accent : c.secondary);
        g.moveTo(x, yy + 7); g.lineTo(x+3, yy+2); g.lineTo(x+7,yy); g.lineTo(x+2,yy-2);
        g.lineTo(x,yy-7); g.lineTo(x-2,yy-2); g.lineTo(x-7,yy); g.lineTo(x-3,yy+2); g.close(); g.fill();
      }
    }
    return this.image(n, 'Target', this.art.portraits.get(target.cardNo), 0, y, size);
  }
  private choice(n: Node, p: Extract<FunPage,{kind:'choice'}>) {
    const { target } = p, c = this.art.colors, s = this.flow.session;
    const header = plate(n, 'TargetName', 0, 133, 255, 40, c.surface);
    label(header, this.name(target.cardNo), -38, 0, 145, 21, c.text).isBold = true;
    this.badge(header, target.rarity, 84, 0, 56, c['rarity' + target.rarity]);
    this.stage(n, target, 72, 105, true);
    this.badge(n, this.text(s.card(target.cardNo)?.state === 'owned' ? 'owned' : 'unowned'), 104, 53, 65, c.surface, 12);
    this.action(n, 'GiveUp', this.text('giveUp'), 270, 129, 82, () => this.flow.setPage(), true);
    ballKinds.forEach((ball, i) => {
      const count = ball === 'normal' ? Infinity : s.balls[ball], enabled = count > 0;
      const card = plate(n, 'Ball-' + ball, (i - 1) * 157, -38, 144, 106, enabled ? c.surface : '#ABB3C1', enabled ? c.primary : '#848E9C');
      this.image(card, 'Ball', this.art.balls[ball], 0, 20, 47);
      label(card, this.text(ball) + '  ' + (ball === 'normal' ? this.text('unlimited') : '×' + count), 0, -11, 138, 17, c.text).isBold = true;
      this.badge(card, ball === 'normal' ? this.text('base') : '×' + s.ballMultipliers[ball], 0, -36, 67, c.background, 12);
      if (enabled) click(card, () => void this.flow.throwBall(ball));
    });
    this.pity(n, target.cardNo, -125);
    if (p.error) this.badge(n, this.text('ballError'), 0, 23, 275, c.accent, 13);
  }
  private result(n: Node, p: Extract<FunPage,{kind:'result'}>) {
    const { target, receipt } = p, c = this.art.colors;
    this.title(n, this.text(receipt.hit ? 'hit' : 'miss'), 0, 132, 350);
    if (receipt.pity) this.badge(n, this.text('pity'), 142, 129, 104, c.accent, 17);
    this.image(n, 'OpenedBall', this.art.balls[receipt.ballKind], receipt.hit ? 0 : -50, 20, 63);
    const pet = this.stage(n, target, 50, 110, receipt.hit);
    if (receipt.hit) {
      tween(pet).by(.22, {position: new Vec3(0, 14, 0)}).by(.22, {position: new Vec3(0, -14, 0)}).start();
      const card = plate(n, 'CapturedCard', 0, -46, 325, 59, c.surface, c.secondary);
      this.image(card, 'Portrait', this.art.portraits.get(target.cardNo), -116, 0, 50);
      label(card, this.name(target.cardNo), -13, 10, 142, 20, c.text).isBold = true;
      this.badge(card, target.rarity, 90, 10, 48, c['rarity'+target.rarity]);
      label(card, this.text('stored'), 0, -15, 154, 14, c.text);
    } else {
      tween(pet).by(.58, {position: new Vec3(80, 13, 0)}).start();
      this.pity(n, target.cardNo, -51);
    }
    this.action(n, 'Continue', this.text('continue'), 0, -120, 204, () => this.flow.setPage());
  }
  private settlement(n: Node, p: Extract<FunPage,{kind:'settlement'}>) {
    const {won, elapsedMs, sprites} = p.result, c = this.art.colors;
    const card = plate(n, 'Summary', 0, 0, 570, 302, c.surface, c.primary);
    this.title(card, this.text(won === null ? 'exit' : won ? 'victory' : 'defeat'), 0, 119, 500);
    const secs = Math.floor(elapsedMs / 1000);
    label(card, this.text('time').replace('{m}',String(Math.floor(secs / 60))).replace('{s}',String(secs % 60)), 0, 87, 340, 15, c.text);
    const x = won === false ? 104 : 0, width = won === false ? 316 : 495;
    if (won === false) {
      const partner = this.image(card, 'Companion', this.art.portraits.get(this.art.partner), -166, 11, 110);
      partner.angle = -9;
      label(card, this.text('weak'), -166, -53, 180, 16, c.text);
    }
    const rack = plate(card, 'Captured', x, 0, width, 127, c.background);
    label(rack, this.text('caught'), 0, 45, width - 12, 17, c.text).isBold = true;
    if (!sprites.length) label(rack, this.text('none'), 0, -9, width-16, 15, c.text);
    sprites.forEach((sprite, i) => {
      const step = (width - 9) / sprites.length, xx = (i - (sprites.length - 1) / 2) * step;
      const entry = plate(rack, 'Species-' + i, xx, -10, Math.min(144, step-6), 82, c.surface);
      this.image(entry, 'Portrait', this.art.portraits.get(sprite.cardNo), 0, 10, 54);
      const rarity = this.flow.session.encounters.find(e => e.cardNo === sprite.cardNo)?.rarity ?? '';
      label(entry, this.name(sprite.cardNo) + ' ' + rarity, 0, -25, Math.min(140, step-8), 14, c.text).overflow = Label.Overflow.SHRINK;
    });
    if (won === null) {
      this.action(card, 'Return', this.text('return'), 0, -114, 148, () => this.flow.leave('exit'));
      return;
    }
    const choices = settlementChoices(won);
    const buttons = { study: ['Study', 'study'], replay: ['Replay', 'replay'], plaza: ['Plaza', 'returnPlaza'] };
    choices.forEach((choice, i) => {
      const [id, key] = buttons[choice];
      const x = (i - (choices.length - 1) / 2) * 172;
      this.action(card, id, this.text(key), x, -114, 160, () => this.flow.chooseSettlement(choice), i > 0);
    });
  }
  draw() {
    const p = this.flow.page;
    if (!p) return;
    const state = p.kind === 'result' ? p.receipt.pity ? 'Pity' : p.receipt.hit ? 'Hit' : 'Miss' :
      p.kind === 'settlement' ? p.result.won === null ? 'Exit' : p.result.won ? 'Victory' : 'Defeat' :
      ({choice:'Choice',tutorial:'Tutorial',offline:'Offline',denied:'Denied',waiting:'Waiting',retry:'CaptureRetry',finishing:'Finishing',finishRetry:'FinishRetry',leaving:'Leaving'} as const)[p.kind];
    const name = 'Fun' + state;
    if (this.previous === p && this.modals.overlay?.name === name) return;
    this.previous = p;
    const n = this.modals.funOverlay(name);
    if (p.kind === 'choice') { this.choice(n,p); return; }
    if (p.kind === 'result') { this.result(n,p); return; }
    if (p.kind === 'settlement') { this.settlement(n,p); return; }
    const c = this.art.colors;
    const card = plate(n, 'Notice', 0, 0, 456, 218, c.surface, c.primary);
    const titleKey = ({tutorial:'tutorial',offline:'offline',denied:'denied',waiting:'waiting',
      retry:'retryCapture',finishing:'finishing',finishRetry:'retryFinish',leaving:'leaving'} as const)[p.kind];
    this.title(card,this.text(titleKey),0,72,428);
    if (p.kind === 'waiting' || p.kind === 'retry') {
      this.image(card,'Ball',this.art.balls[p.ball],0,14,68);
      if (p.kind === 'waiting') label(card,this.text('confirming'),-97,-69,230,15,c.text);
      else this.action(card,'Retry',this.text('retry'),-97,-69,140,() => void this.flow.throwBall(p.ball));
      this.action(card,'Return',this.text('leaveWait'),98,-69,172,() => void this.flow.abandon(),true);
    } else if (p.kind === 'finishRetry' || p.kind === 'finishing') {
      if (p.kind === 'finishRetry') this.action(card,'Retry',this.text('retry'),-97,-59,140,() => void this.flow.finish(p.won,p.seconds));
      this.action(card,'Return',this.text('leaveWait'),p.kind === 'finishRetry' ? 98 : 0,-59,172,() => void this.flow.abandon(),true);
    } else if (p.kind !== 'leaving') {
      const lines = p.kind === 'tutorial' ? ['moveHint','cageHint','firstHint'] :
        p.kind === 'denied' ? [p.code in this.art.words ? p.code : 'denied'] : ['offlineHint'];
      lines.forEach((key,i) => label(card,this.text(key),0,27-i*23,440,15,c.text));
      this.action(card,p.kind === 'denied' ? 'Return' : 'Continue',this.text(p.kind === 'denied' ? 'return' : 'continue'),0,-75,172,
        () => p.kind === 'denied' ? this.flow.leave('exit') : this.flow.setPage());
    }
  }
}
