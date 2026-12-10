import { BlockInputEvents, Camera, Color, EventTouch, Graphics, Label, Node, UITransform, Vec3 } from 'cc';
import { CAMERA, REWARDS as R } from '../core/Constants';
import type { CombatUpgrade } from '../core/Combat';
import type { ExploreSettings } from '../core/ExploreSettings';
import type { InteractionRun } from '../core/InteractionRun';
import type { Inventory } from '../core/Inventory';
import { amber, button, click, edge, element, icon, ink, label, muted, panel, plate } from './ForestUI';

import { fitForestPanel, touchQuizLayout } from './ForestViewport';

const rarityNames = ['普通', '精良', '稀有', '史诗', '传说'];
type MixSlider = 'fov' | 'master' | 'music' | 'sfx';
export type ModalActions = {
  option(n: number): void;
  back(): void;
  reset(): void;
  page(delta: number): void;
  resume(): void;
  settings(open: boolean): void;
  change(patch: Partial<ExploreSettings>): void;
};

function stripe(parent: Node, w: number, y: number, color: string) {
  const g = element(parent, 'Rarity', 0, y, w, 4).addComponent(Graphics);
  g.fillColor = new Color(color);
  g.roundRect(-w / 2, -2, w, 4, 2);
  g.fill();
}

export class Modals {
  overlay?: Node;
  private shade?: Node;
  private width = 960;
  private height = 640;
  constructor(private root: Node, private camera: Camera, private actions: ModalActions,
    private words: Record<string, string>, private touchLayout: boolean,
    private nativeLayout = false, private quit?: () => void) {}

  layout(width: number, height: number) {
    this.width = width;
    this.height = height;
    if (this.shade) this.drawShade();
    this.positionOverlay();
  }
  private positionOverlay() {
    if (!this.overlay) return;
    const portrait = this.touchLayout && this.height > this.width;
    const { width, height } = this.overlay.getComponent(UITransform)!;
    if (this.nativeLayout) {
      const scale = this.overlay.name.startsWith('Fun')
        ? Math.min(1.5, (this.width - 12) / width, (this.height - 12) / height)
        : fitForestPanel({ width: this.width, height: this.height }, { width, height });
      this.overlay.setScale(scale, scale, 1);
      this.overlay.setPosition(0, 0, 0);
      return;
    }
    const scale = portrait ? Math.min(2.3, this.width * .94 / width, this.height * .9 / height) : 1;
    this.overlay.setScale(scale, scale, 1);
    const side = !portrait && this.overlay.name === 'Quiz' && this.width > 900;
    this.overlay.setPosition(side ? (this.width - width) / 2 - 20 : 0, 0);
  }
  clear() {
    for (const n of [this.overlay, this.shade]) {
      if (n) { n.active = false; n.destroy(); }
    }
    this.overlay = this.shade = undefined;
  }
  private drawShade() {
    const n = this.shade!;
    n.getComponent(UITransform)!.setContentSize(this.width, this.height);
    const g = n.getComponent(Graphics)!;
    g.clear();
    g.fillColor = new Color('#2118399c');
    g.rect(-this.width / 2, -this.height / 2, this.width, this.height);
    g.fill();
  }
  funOverlay(name: string) {
    this.clear();
    this.shade = element(this.root, 'ModalShade', 0, 0, this.width, this.height);
    this.shade.addComponent(Graphics);
    this.shade.addComponent(BlockInputEvents);
    this.drawShade();
    const n = element(this.root, name, 0, 0, 644, 320);
    n.addComponent(BlockInputEvents);
    this.overlay = n;
    this.positionOverlay();
    return n;
  }
  private panel(name: string, title: string, detail: string, w: number, h: number, titleColor = '#504463') {
    this.clear();
    this.shade = element(this.root, 'ModalShade', 0, 0, this.width, this.height);
    this.shade.addComponent(Graphics);
    this.shade.addComponent(BlockInputEvents);
    this.drawShade();
    const n = plate(this.root, name, 0, 0, w, h, panel, edge);
    n.addComponent(BlockInputEvents);
    this.overlay = n;
    this.positionOverlay();
    const headHeight = detail ? (this.nativeLayout ? 54 : 78) : 52;
    const head = plate(n, 'TitleBand', 0, h / 2 - headHeight / 2 - 7, w - 14, headHeight, titleColor);
    label(head, title, 0, detail ? 10 : 0, w - 40, this.nativeLayout ? 21 : 25, '#fffdf8').isBold = true;
    if (detail) label(head, detail, 0, this.nativeLayout ? -13 : -17, w - 40, 14, '#f0e8f4');
    return n;
  }
  levelUp(skill: string, level: number, offers: readonly CombatUpgrade[]) {
    const n = this.panel('LevelUp', this.words.levelChoice, 'Lv.' + level + '    ' + skill, 640, 248);
    offers.forEach((o, i) => {
      const card = plate(n, 'Upgrade-' + i, (i - 1) * 197, -38, 182, 128, '#f4f0f5', edge);
      // The existing draft offers first-tier increments for the equipped skill.
      stripe(card, 180, 60, R.rarityColors[0]);
      label(card, rarityNames[0] + '   ·   ' + (i + 1), 0, 35, 154, 13, muted);
      label(card, o.name, 0, 4, 164, 20).isBold = true;
      label(card, o.description, 0, -27, 166, 14, muted).overflow = Label.Overflow.SHRINK;
      click(card, () => this.actions.option(i));
    });
  }
  settlement(result: { won: boolean; seconds: number; kills: number }, bag: Inventory, restart: () => void, plaza?: () => void) {
    if (this.overlay?.name === 'Settlement') return;
    const w = this.words;
    const n = this.panel('Settlement', '探索' + (result.won ? w.victory : w.defeat),
      result.won ? '已通过森林传送门' : '训练家倒下了', 466, 252, result.won ? '#327263' : '#815169');
    const elapsed = Math.floor(result.seconds / 60) + ':' + String(Math.floor(result.seconds % 60)).padStart(2, '0');
    const stats = [[w.elapsed, elapsed], [w.kills, String(result.kills)], ['伙伴' + w.level, 'Lv.' + bag.level]];
    stats.forEach(([caption, value], i) => {
      const x = (i - 1) * 137;
      const kpi = plate(n, 'Result-' + i, x, -12, 123, 62, '#f3eef4');
      label(kpi, caption, 0, 13, 118, 13, muted);
      label(kpi, value, 0, -12, 118, 22, ink).isBold = true;
    });
    const h = this.nativeLayout ? 52 : 40;
    button(n, 'Restart', plaza ? w.replay : w.restart, plaza ? -84 : 0, -86, 146, h, restart);
    if (plaza) button(n, 'Plaza', w.returnPlaza, 84, -86, 146, h, plaza);
  }
  pause(name: string, bag: Inventory) {
    const w = this.words;
    const n = this.panel('Pause', w.pause, name + '    Lv.' + bag.level, 386, 220);
    label(n, '生命   ' + Math.ceil(bag.hp) + ' / ' + bag.maxHp + '       金币   ' + bag.gold, 0, 1, 340, 16);
    const h = this.nativeLayout ? 48 : 40;
    const width = this.quit ? 110 : 140;
    button(n, 'Settings', w.settings, this.quit ? -120 : -82, -64, width, h, () => this.actions.settings(true));
    if (this.quit) button(n, 'ExitForest', w.exitForest, 0, -64, width, h, this.quit);
    button(n, 'Resume', w.resume, this.quit ? 120 : 82, -64, width, h, this.actions.resume);
  }
  settings(values: ExploreSettings) {
    const w = this.words;
    // Keep the six settings on one landscape screen with full-height touch targets.
    const touch = this.nativeLayout;
    const panelWidth = touch ? Math.min(600, this.width - 12) : 470;
    const column = panelWidth / 4;
    const n = this.panel('Settings', w.settings, '', panelWidth, touch ? 289 : 408);
    const slider = (key: MixSlider, y: number, min: number, max: number, step: number, columnX = 0) => {
      const width = touch ? 2 * column - 44 : 194;
      const textY = touch ? y + 16 : y;
      label(n, w[key], touch ? columnX - width / 2 + 52 : -150, textY, 105, 16, ink, Label.HorizontalAlign.LEFT);
      const track = element(n, 'Slider-' + key, touch ? columnX : 27, touch ? y - 6 : y, width + 18, touch ? 44 : 34);
      const g = track.addComponent(Graphics);
      const readout = label(n, '', touch ? columnX + width / 2 - 35 : 166, textY, 70, 16, amber, Label.HorizontalAlign.RIGHT);
      const draw = (value: number) => {
        const filled = (value - min) / (max - min) * width;
        g.clear();
        g.fillColor = new Color('#d9d3df');
        g.roundRect(-width / 2, -4, width, 8, 4); g.fill();
        if (filled > 0) {
          g.fillColor = new Color('#548b79');
          g.rect(-width / 2, -3, filled, 6); g.fill();
        }
        g.fillColor = new Color(ink);
        g.circle(filled - width / 2, 0, 8); g.fill();
        readout.string = key === 'fov' ? value + '°' : Math.round(value * 100) + '%';
      };
      draw(values[key]);
      const set = (event: EventTouch) => {
        const at = event.getLocation();
        // This orthographic canvas is centred on the forest scene's origin.
        const world = this.camera.screenToWorld(new Vec3(at.x, at.y, 0));
        const x = track.getComponent(UITransform)!.convertToNodeSpaceAR(world).x;
        const ratio = Math.max(0, Math.min(1, x / width + .5));
        const value = Number((min + Math.round(ratio * (max - min) / step) * step).toFixed(2));
        draw(value);
        this.actions.change({ [key]: value });
      };
      track.on(Node.EventType.TOUCH_START, set);
      track.on(Node.EventType.TOUCH_MOVE, set);
    };
    slider('fov', touch ? 57 : 116, CAMERA.fovMin, CAMERA.fovMax, 1, -column);
    slider('master', touch ? 57 : 73, 0, 1, .05, column);
    slider('music', touch ? 0 : 30, 0, 1, .05, -column);
    slider('sfx', touch ? 0 : -13, 0, 1, .05, column);
    const toggle = (key: 'showMinimap' | 'mapNorthUp', caption: string, y: number, choices: string[], columnX: number) => {
      if (!touch) label(n, caption, -138, y, 129, 16, ink, Label.HorizontalAlign.LEFT);
      let value = values[key];
      const width = touch ? 2 * column - 32 : 192;
      const switcher = plate(n, 'Toggle-' + key, touch ? columnX : 105, touch ? -61 : y, width, touch ? 44 : 32, '#e9f2ed', '#a3bbaf');
      const text = () => (touch ? caption + ' · ' : '') + choices[Number(value)];
      const current = label(switcher, text(), 0, 0, width - 8, 15);
      click(switcher, () => {
        value = !value;
        current.string = text();
        this.actions.change({ [key]: value });
      });
    };
    toggle('showMinimap', w.minimap, -62, [w.off, w.on], -column);
    toggle('mapNorthUp', w.mapOrientation, -104, [w.cameraUp, w.northUp], column);
    button(n, 'Back', w.back, 0, touch ? -113 : -162, 146, touch ? 44 : 36, () => this.actions.settings(false));
  }
  quiz(run: InteractionRun, selected: number[], feedback: string) {
    const s = run.session;
    if (s?.phase !== 'quiz') return;
    const q = s.queue.current,
      altar = s.site.kind === 'altar',
      types = { choice: '单选', match: '配对', order: '排序' };
    const touch = this.nativeLayout ? touchQuizLayout({ width: this.width, height: this.height },
      !!q.left, q.options.length) : undefined;
    const h = touch?.height ?? (q.type === 'match' ? 386 : 350), w = touch?.width ?? 540;
    const n = this.panel(
      'Quiz',
      altar ? '学习祭坛' : '宝箱试题',
      types[q.type] +
        '    ' +
        (s.queue.correct + 1) +
        ' / ' +
        s.queue.total +
        (altar ? '     ' + s.site.tier + ' 级祭坛' : ''),
      w,
      h,
    );
    label(n, q.prompt, 0, touch?.promptY ?? h / 2 - 112, w - 28, 20).overflow = Label.Overflow.SHRINK;
    if (q.left)
      label(n, q.left.map((v, i) => i + 1 + '. ' + v).join('     '), 0, touch?.pairY ?? h / 2 - 148, w - 28, 18, amber).overflow = Label.Overflow.SHRINK;
    const y = h / 2 - (q.left ? 203 : 166);
    q.options.forEach((text, i) => {
      const rank = selected.indexOf(i),
        x = ((i % 2) - 0.5) * (touch ? touch.optionWidth + 10 : 235);
      const option = plate(
        n,
        'Option-' + i,
        x,
        touch?.rowY(i) ?? y - Math.floor(i / 2) * 53,
        touch?.optionWidth ?? 223,
        touch ? 44 : 43,
        rank >= 0 ? '#dcefe2' : '#f4f1f6',
        rank >= 0 ? '#63947a' : edge,
      );
      label(option, (rank >= 0 ? '✓ ' + (rank + 1) + '   ' : '') + text, 0, 0, touch ? touch.optionWidth - 10 : 211, 17).overflow = Label.Overflow.SHRINK;
      click(option, () => this.actions.option(i));
    });
    label(n, feedback, 0, touch?.feedbackY ?? -h / 2 + 67, w - 35, 14, amber);
    button(n, 'CloseQuiz', '离开', q.type === 'choice' ? 0 : -62, touch?.controlsY ?? -h / 2 + 31, 112, touch ? 44 : 32, this.actions.back);
    if (q.type !== 'choice') button(n, 'Reset', '重新排列', 62, touch?.controlsY ?? -h / 2 + 31, 112, touch ? 44 : 32, this.actions.reset);
  }
  reward(run: InteractionRun) {
    const s = run.session;
    if (s?.phase !== 'reward') return;
    const isAltar = s.site.kind === 'altar',
      count = s.offers.length,
      w = 640,
      h = 288;
    const n = this.panel(
      'Reward',
      isAltar ? this.words.blessingChoice : this.words.chestChoice,
      s.picks === 2 ? '从四项祝福中选择两项' : isAltar ? '选择一项，本局生效' : '选择一件，放入背包',
      w,
      h,
    );
    const step = (w - 38) / count;
    s.offers.forEach((o, i) => {
      const card = plate(
        n,
        'Reward-' + i,
        (i - (count - 1) / 2) * step,
        -40,
        step - 10,
        136,
        '#f4f0f5',
        edge,
      );
      stripe(card, step - 12, 64, R.rarityColors[o.rarity]);
      icon(card, o.icon, 0, 36);
      label(card, o.name, 0, 1, step - 18, 19);
      label(card, rarityNames[o.rarity], 0, -22, step - 15, 12, muted);
      const info = label(card, o.description, 0, -45, step - 15, 14, muted);
      info.overflow = Label.Overflow.SHRINK;
      click(card, () => this.actions.option(i));
    });
  }
  inventory(bag: Inventory, page: number, roster: ReadonlyMap<number, string>) {
    const rows = [
      ...bag.items
        .filter((i) => bag.stacks.has(i.id))
        .map((i) => ({ name: i.name + ' ×' + bag.stacks.get(i.id), detail: i.description, icon: i.icon })),
      ...bag.blessings.map((b) => ({ name: b.name, detail: b.description, icon: b.icon })),
      ...Array.from(bag.research, ([no, value]) => ({
        name: roster.get(no) ?? String(no),
        detail: '研究度 +' + value,
        icon: { shape: 'leaf', color: '#88caa7' },
      })),
    ];
    const pages = Math.max(1, Math.ceil(rows.length / 5)),
      current = Math.min(page, pages - 1);
    const n = this.panel(
      'Inventory',
      this.words.bag,
      '金币 ' + bag.gold + '     生命 ' + Math.ceil(bag.hp) + ' / ' + bag.maxHp,
      530,
      356,
    );
    if (!rows.length) label(n, '背包里还没有物品', 0, 4, 380, 18, muted);
    rows.slice(current * 5, current * 5 + 5).forEach((r, i) => {
      const y = 74 - i * 36;
      icon(n, r.icon, -221, y);
      label(n, r.name, -123, y, 160, 16, ink, Label.HorizontalAlign.LEFT);
      label(n, r.detail, 85, y, 270, 14, muted, Label.HorizontalAlign.LEFT).overflow = Label.Overflow.SHRINK;
    });
    const footerHeight = this.nativeLayout ? 44 / n.scale.y : 31;
    if (pages > 1) {
      button(n, 'Prev', '上一页', -153, -145, 90, footerHeight, () => this.actions.page(-1));
      button(n, 'Next', '下一页', 153, -145, 90, footerHeight, () => this.actions.page(1));
    }
    button(n, 'CloseBag', '返回森林', 0, -145, 112, footerHeight, this.actions.back);
  }
}
