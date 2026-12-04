import { Color, Graphics, Label, Mask, Node, Sprite, SpriteFrame, Texture2D, UIOpacity, UITransform } from 'cc';
import { BOSS, HUD_FEEDBACK as H, MINIMAP, REWARDS } from '../core/Constants';
import type { BossBrain } from '../core/BossBrain';
import type { Combat } from '../core/Combat';
import type { Enemy } from '../core/EnemyWorld';
import { dangerMeter, HudFeedback } from '../core/HudFeedback';
import type { Inventory } from '../core/Inventory';
import type { SpawnDirector } from '../core/SpawnDirector';
import { click, element, icon, label } from './ForestUI';

type Words = Record<string, string>;
type Weapon = Pick<Combat, 'cooldown' | 'cooldownPeriod' | 'level'>;
const paper = '#fffdf9', ink = '#2a2440', soft = '#5a5478', plum = '#2e2848', white = '#ffffff';
const elementColors: Record<string, string> = {
  钢: '#b8c8d8', 土: '#e0b860', 雷: '#ffd82a', 水: '#3aa0ff', 一般: '#c8c4a8',
};
const hpPalette = [
  ['#8af5ae', '#4ade7e', '#22b858'],
  ['#fff09a', '#ffd23a', '#f2a516'],
  ['#ffa0a0', '#ff5a5f', '#e0303e'],
];
const center = Label.HorizontalAlign.CENTER, left = Label.HorizontalAlign.LEFT, right = Label.HorizontalAlign.RIGHT;

function graphics(p: Node, name: string, x: number, y: number, w: number, h: number) {
  return element(p, name, x, y, w, h).addComponent(Graphics);
}
function rounded(g: Graphics, x: number, y: number, w: number, h: number, radius: number, color: string) {
  if (w <= 0 || h <= 0) return;
  g.fillColor = new Color(color);
  g.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
  g.fill();
}
function disc(g: Graphics, x: number, y: number, radius: number, color: string) {
  g.fillColor = new Color(color);
  g.circle(x, y, radius);
  g.fill();
}
function surface(p: Node, name: string, x: number, y: number, w: number, h: number, radius: number,
  fill = paper, rim = white) {
  const g = graphics(p, name, x, y, w, h);
  rounded(g, -w / 2 + 1, -h / 2 - 2.5, w, h, radius, '#241c35a0');
  rounded(g, -w / 2, -h / 2, w, h, radius, rim);
  rounded(g, -w / 2 + 2, -h / 2 + 2, w - 4, h - 4, radius - 2, fill);
  return g.node;
}
function twoTone(n: Node, w: number, h: number, radius: number) {
  const g = n.getComponent(Graphics)!, x = w / 2 - 2, y = h / 2 - 2;
  const r = Math.min(radius - 2, y);
  g.fillColor = new Color('#4a4068');
  g.moveTo(-x, 0); g.lineTo(-x, y - r); g.quadraticCurveTo(-x, y, -x + r, y);
  g.lineTo(x - r, y); g.quadraticCurveTo(x, y, x, y - r); g.lineTo(x, 0);
  g.close(); g.fill();
}
function emptySlot(p: Node, name: string, x: number, y: number, w: number, h: number, radius: number) {
  const g = graphics(p, name, x, y, w, h);
  rounded(g, -w / 2, -h / 2, w, h, radius, '#ffffff47');
  g.strokeColor = new Color('#ffffff8c'); g.lineWidth = 2;
  g.roundRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2, radius - 1); g.stroke();
  rounded(g, -4, -1, 8, 2, 1, '#ffffffac');
  return g.node;
}
function lettering(p: Node, name: string, value: string, x: number, y: number, width: number, size: number,
  color = ink, align = center, bold = true) {
  const l = label(p, value, x, y, width, size, color, align);
  l.node.name = name;
  l.isBold = bold;
  l.overflow = Label.Overflow.SHRINK;
  return l;
}
function picture(p: Node, name: string, x: number, y: number, size: number) {
  const s = element(p, name, x, y, size, size).addComponent(Sprite);
  s.sizeMode = Sprite.SizeMode.CUSTOM;
  s.trim = false;
  return s;
}
function pixelArt(frame: SpriteFrame) {
  // .tl-portrait img and the skill/type icons use image-rendering: pixelated in the original HUD.
  frame.packable = false;
  frame.texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
  frame.texture.setMipFilter(Texture2D.Filter.NONE);
  return frame;
}
function progressArc(g: Graphics, radius: number, value: number, width: number, color: string) {
  if (value <= 0) return;
  g.strokeColor = new Color(color);
  g.lineWidth = width;
  g.arc(0, 0, radius, Math.PI / 2, Math.PI / 2 - 2 * Math.PI * value, false);
  g.stroke();
}
function clockText(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}
function textWidth(text: string, size: number) {
  let width = 0;
  for (const ch of text) width += ch.charCodeAt(0) > 255 ? size : size * 0.61;
  return width;
}
function makeVitals(root: Node, t: Words) {
  const node = element(root, 'Vitals', 0, 0, 228, 82);
  surface(node, 'Nameplate', 129, -41, 188, 64, 16);
  const trainer = lettering(node, 'TrainerName', t.trainer, 127, -25, 101, 18, ink, left);
  const type = picture(node, 'AttributeIcon', 186, -25, 17);
  const typeName = lettering(node, 'Attribute', '', 204, -25, 24, 11, soft);
  const bar = graphics(node, 'HPBar', 150, -57, 137, 12);
  lettering(node, 'HealthCaption', t.health, 93, -44, 26, 10, soft, left);
  const hp = lettering(node, 'HealthValue', '', 170, -44, 89, 12, ink, right);
  const medal = graphics(node, 'Medal', 36, -39, 78, 78);
  disc(medal, 1, -2.5, 38, '#241c35a0');
  disc(medal, 0, 0, 38, white);
  disc(medal, 0, 0, 35.5, '#e4e0f0');
  disc(medal, 0, 0, 30.5, white);
  disc(medal, 0, 0, 28.5, '#d5eced');
  const ring = graphics(medal.node, 'ExperienceRing', 0, 0, 76, 76);
  const clip = element(medal.node, 'PortraitMask', 0, 0, 56, 56);
  clip.addComponent(Mask).type = Mask.Type.GRAPHICS_ELLIPSE;
  // All eight 128px portrait sheets include the whole figure. Frame the face within the original medal.
  const portrait = picture(clip, 'TrainerPortrait', 0, -36, 154);
  const chip = surface(medal.node, 'LevelBadge', 0, -33, 55, 21, 8, plum);
  twoTone(chip, 55, 21, 8);
  const level = lettering(chip, 'Level', t.levelMark + ' 1', 0, 0, 49, 13, white);
  return { node, trainer, type, typeName, bar, hp, ring, portrait, level };
}
function makeStage(root: Node, t: Words) {
  const node = surface(root, 'ForestClock', 0, 0, 228, 51, 15);
  const forest = graphics(node, 'ForestEmblem', -91, 0, 29, 29);
  disc(forest, 0, 0, 13, '#d7eedb');
  forest.fillColor = new Color('#328158');
  forest.moveTo(-6, -6); forest.lineTo(-4, 3); forest.lineTo(6, 8);
  forest.lineTo(6, -1); forest.lineTo(1, -6); forest.close(); forest.fill();
  forest.strokeColor = new Color('#f8fff1'); forest.lineWidth = 1.3;
  forest.moveTo(-6, -7); forest.lineTo(2, 3); forest.stroke();
  lettering(node, 'Biome', t.forest, -37, 8, 76, 17, ink, left);
  const zone = lettering(node, 'Zone', t.zone.replace('{n}', String(BOSS.stage)), -37, -11, 76, 12, soft, left);
  const timer = surface(node, 'TimerPill', 55, 0, 102, 34, 17, plum, '#eeeaf4');
  twoTone(timer, 102, 34, 17);
  const glyph = graphics(timer, 'ClockFace', -32, 0, 17, 17);
  glyph.lineWidth = 1.8; glyph.strokeColor = new Color('#bfe6e0');
  glyph.circle(0, 0, 6); glyph.stroke();
  glyph.moveTo(0, 3.5); glyph.lineTo(0, 0); glyph.lineTo(3, -1.5); glyph.stroke();
  const clock = lettering(timer, 'Countdown', '10:00', 12, 0, 66, 22, white);
  const danger = surface(node, 'Danger', 7, -30, 159, 20, 10);
  lettering(danger, 'DangerCaption', t.danger, -56, 0, 35, 10, soft);
  const grade = lettering(danger, 'DangerGrade', '', -20, 0, 41, 11, ink);
  const meter = graphics(danger, 'DangerSegments', 37, 0, 69, 6);
  return { node, zone, clock, grade, meter };
}
function makeSkillBar(root: Node, t: Words, keyboardHints: boolean) {
  const node = element(root, 'CompanionSkill', 0, 0, 264, 84);
  const tag = surface(node, 'CompanionNameplate', 63, 68, 126, 24, 12);
  const name = lettering(tag, 'Companion', '', 0, 0, 113, 13);
  const slot = surface(node, 'Skill-1', 29, 28, 57, 55, 13, '#eeeeea');
  const tone = graphics(slot, 'AttributeColor', 0, 0, 53, 51);
  const type = picture(slot, 'SkillIcon', 0, 0, 24);
  const cooldown = graphics(slot, 'CooldownMask', 0, 0, 51, 49);
  const skill = lettering(slot, 'SkillName', '', 0, 17, 51, 11);
  const skillLevel = lettering(slot, 'SkillLevel', '', 10, -17, 27, 10, ink, right);
  const slots = [slot, ...[1, 2].map(i =>
    emptySlot(node, 'Skill-' + (i + 1), 29 + i * 63, 28, 57, 55, 13))];
  const ultimate = element(node, 'Ultimate', 225, 30, 64, 64);
  const medallion = graphics(ultimate, 'ChargeRing', 0, 0, 64, 64);
  const ultIcon = picture(ultimate, 'UltimateIcon', 0, 6, 22);
  const charge = lettering(ultimate, 'Charge', t.unavailable, 0, -11, 44, 10, white);
  const key = surface(ultimate, 'UltimateKey', 23, -21, 22, 21, 7);
  lettering(key, 'R', 'R', 0, 0, 19, 13);
  key.active = keyboardHints;
  const ultTag = surface(node, 'UltimateTitle', 225, 68, 65, 22, 11);
  lettering(ultTag, 'UltimateCaption', t.ultimate, 0, 0, 59, 12);
  return { node, name, tone, type, cooldown, skill, skillLevel, medallion, ultIcon, charge, slots, tag, ultimate, ultTag };
}
function makeInventory(root: Node, t: Words, open: () => void, keyboardHints: boolean) {
  const node = element(root, 'QuickInventory', 0, 0, 204, 92);
  const cells = element(node, 'Items', 0, 37, 204, 40);
  const bag = surface(node, 'Bag', -40, 14, 79, 28, 13);
  const key = surface(bag, 'BagKey', -22, 0, 22, 20, 6, plum, plum);
  lettering(key, 'B', 'B', 0, 0, 19, 12, white);
  key.active = keyboardHints;
  lettering(bag, 'BagCaption', t.bag, keyboardHints ? 13 : 0, 0, 42, 14);
  click(bag, open);
  const wallet = surface(node, 'Gold', -128, 14, 79, 28, 13);
  const coin = graphics(wallet, 'Coin', -22, 0, 18, 18);
  disc(coin, 0, 0, 8, '#c58630'); disc(coin, 0, 1, 6.4, '#f8cf66');
  coin.strokeColor = new Color('#b77b29'); coin.lineWidth = 1.5;
  coin.moveTo(0, 4); coin.lineTo(2.5, 0); coin.lineTo(0, -3); coin.lineTo(-2.5, 0); coin.close(); coin.stroke();
  const gold = lettering(wallet, 'GoldValue', '0', 9, 0, 43, 14);
  return { node, cells, gold, bag, wallet };
}
function makeKills(root: Node, t: Words) {
  const node = surface(root, 'KillCounter', 0, 0, 108, 27, 13);
  const mark = graphics(node, 'Target', -39, 0, 16, 16);
  mark.lineWidth = 2; mark.strokeColor = new Color('#81728e'); mark.circle(0, 0, 5.6); mark.stroke();
  disc(mark, 0, 0, 2, '#81728e');
  lettering(node, 'KillsCaption', t.kills, -9, 0, 43, 12, soft);
  const kills = lettering(node, 'Kills', '0', 31, 0, 32, 15);
  const streak = surface(root, 'Streak', 0, 0, 108, 34, 11, plum);
  lettering(streak, 'StreakCaption', t.streak, -24, 2, 38, 13, '#ffe79a');
  const count = lettering(streak, 'StreakCount', '', 20, 2, 52, 17, white);
  const life = graphics(streak, 'StreakTimer', 0, -10, 88, 3);
  streak.active = false;
  return { node, kills, streak, count, life };
}
function makeGuardian(root: Node, t: Words) {
  const node = surface(root, 'GuardianBar', 0, 0, 370, 68, 14);
  const border = graphics(node, 'GuardianAccent', 0, -31, 340, 3);
  rounded(border, -170, -1.5, 340, 3, 1.5, '#e84a70');
  const mark = graphics(node, 'GuardianEmblem', -158, 1, 36, 37);
  mark.fillColor = new Color('#ebce94');
  mark.moveTo(0, 18); mark.lineTo(16, 9); mark.lineTo(13, -7);
  mark.lineTo(0, -16); mark.lineTo(-13, -7); mark.lineTo(-16, 9); mark.close(); mark.fill();
  mark.fillColor = new Color(plum);
  mark.moveTo(-8, 7); mark.lineTo(-3, 2); mark.lineTo(0, 8); mark.lineTo(3, 2);
  mark.lineTo(8, 7); mark.lineTo(6, -5); mark.lineTo(-6, -5); mark.close(); mark.fill();
  const name = lettering(node, 'GuardianName', '', -73, 17, 122, 17, ink, left);
  const tag = lettering(node, 'GuardianType', '', 32, 17, 83, 11, soft, left);
  const fury = surface(node, 'Fury', 149, 17, 45, 19, 9, '#d81a3a', '#ff5a4a');
  lettering(fury, 'FuryCaption', t.fury, 0, 0, 42, 11, white);
  fury.active = false;
  const bar = graphics(node, 'SegmentedHP', 19, 0, 304, 11);
  const move = lettering(node, 'CurrentMove', '', -45, -18, 179, 12, '#248441', left);
  const hp = lettering(node, 'GuardianHP', '', 119, -18, 103, 11, soft, right);
  node.active = false;
  return { node, name, tag, fury, bar, move, hp };
}
function makeNotices(root: Node, keyboardHints: boolean) {
  const prompt = element(root, 'Prompt', 0, 0, 220, 38);
  const base = graphics(prompt, 'PromptPlate', 0, 0, 220, 38);
  const key = surface(prompt, 'InteractKey', 0, 0, 30, 30, 15, '#ff5a5f', '#e0303e');
  lettering(key, 'E', keyboardHints ? 'E' : '互动', 0, 0, 26, keyboardHints ? 17 : 12, white);
  const promptText = lettering(prompt, 'PromptText', '', 15, 0, 190, 15);
  prompt.active = false;
  const toasts = element(root, 'Toasts', 0, 0, 380, 130);
  const rows = Array.from({ length: H.toastLimit }, (_, i) => {
    const node = graphics(toasts, 'Toast-' + i, 0, -30 * i, 380, 26);
    const text = lettering(node.node, 'Notice', '', 0, 0, 350, 13);
    const opacity = node.node.addComponent(UIOpacity);
    node.node.active = false;
    return { node: node.node, plate: node, text, opacity };
  });
  const banner = element(root, 'GuardianBanner', 0, 0, 350, 71);
  const band = graphics(banner, 'BannerBand', 0, 8, 350, 43);
  const title = lettering(band.node, 'BannerTitle', '', 0, 0, 330, 25, white);
  const detail = surface(banner, 'BannerDetailPlate', 0, -25, 290, 22, 11, '#332b43ed', '#e4d3b7');
  const sub = lettering(detail, 'BannerDetail', '', 0, 0, 277, 12, white);
  const opacity = banner.addComponent(UIOpacity);
  banner.active = false;
  return { prompt, base, key, promptText, toasts, rows, banner, band, title, detail, sub, opacity };
}

export class HUD {
  readonly root: Node;
  readonly minimapHost: Node;
  private readonly words: Words;
  private readonly openBag: () => void;
  private readonly vitals: ReturnType<typeof makeVitals>;
  private readonly stage: ReturnType<typeof makeStage>;
  private readonly skills: ReturnType<typeof makeSkillBar>;
  private readonly inventory: ReturnType<typeof makeInventory>;
  private readonly kills: ReturnType<typeof makeKills>;
  private readonly guardian: ReturnType<typeof makeGuardian>;
  private readonly notices: ReturnType<typeof makeNotices>;
  private readonly feedback = new HudFeedback();
  private width = 960;
  private height = 640;
  private hpKey = '';
  private xpValue = -1;
  private inventoryKey: string | undefined;
  private skillTint = '';
  private cooldownHeight = -1;
  private ultimateKey = '';
  private charge = 0;
  private hasUltimate = false;
  private dangerKey = '';
  private bossKey = '';
  private streakKey = '';
  private mapVisible = true;

  constructor(parent: Node, strings: Words, openBag: () => void, keyboardHints: boolean, private nativeLayout = false) {
    this.words = strings;
    this.openBag = openBag;
    this.root = element(parent, 'HUD', 0, 0, this.width, this.height);
    this.vitals = makeVitals(this.root, strings);
    this.stage = makeStage(this.root, strings);
    this.minimapHost = element(this.root, 'MinimapHost', 0, 0, MINIMAP.diameter, MINIMAP.diameter);
    this.kills = makeKills(this.root, strings);
    this.skills = makeSkillBar(this.root, strings, keyboardHints);
    this.inventory = makeInventory(this.root, strings, openBag, keyboardHints);
    this.guardian = makeGuardian(this.root, strings);
    this.notices = makeNotices(this.root, keyboardHints);
    this.setUltimate(0, false);
    this.layout(this.width, this.height);
  }

  layout(w: number, h: number, compact = false) {
    this.width = w; this.height = h;
    this.root.getComponent(UITransform)!.setContentSize(w, h);
    const x = w / 2, y = h / 2, s = w < 840 ? 0.86 : 1;
    if (this.nativeLayout) {
      const barScale = Math.min(compact ? .76 : .94, w / 680);
      this.vitals.node.setScale(barScale, barScale, 1);
      this.vitals.node.setPosition(-x + 8, y - 5, 0);
      this.stage.node.setScale(barScale, barScale, 1);
      this.stage.node.setPosition(0, y - 6 - 25.5 * barScale, 0);
      const mapRadius = compact ? 39 : 56;
      this.minimapHost.setScale(2 * mapRadius / MINIMAP.diameter, 2 * mapRadius / MINIMAP.diameter, 1);
      this.minimapHost.setPosition(x - 55 - mapRadius, y - 6 - mapRadius, 0);
      this.skills.node.setPosition(x - (compact ? 28 : 34), y - 104, 0);
      const slotScale = Math.min(compact ? .64 : .88, Math.max(.38, (h - 210) / 183));
      this.skills.slots.forEach((slot, i) => {
        slot.setScale(slotScale, slotScale, 1);
        slot.setPosition(0, -(28 + 61 * i) * slotScale, 0);
      });
      this.skills.tag.active = this.skills.ultimate.active = this.skills.ultTag.active = false;
      // The touch layer owns the bag and charged ultimate controls. Item details remain in the bag.
      this.inventory.cells.active = this.inventory.bag.active = false;
      this.inventory.node.setPosition(-x + 7, y - 83 * barScale - 17, 0);
      this.inventory.node.setScale(barScale, barScale, 1);
      this.inventory.wallet.setPosition(42, 0, 0);
      this.guardian.node.setScale(barScale, barScale, 1);
      this.guardian.node.setPosition(0, y - 102 * barScale, 0);
      this.notices.prompt.setPosition(0, -y + h * .22, 0);
      this.placeNotices();
      return;
    }
    this.vitals.node.setPosition(-x + 14, y - 11, 0);
    this.stage.node.setPosition(0, y - 35, 0);
    this.minimapHost.setScale(s, s, 1);
    const mapRadius = MINIMAP.diameter * s / 2;
    this.minimapHost.setPosition(x - 15 - mapRadius, y - 12 - mapRadius, 0);
    this.skills.node.setPosition(-x + 15, -y + 15, 0);
    this.inventory.node.setPosition(x - 15, -y + 15, 0);
    this.guardian.node.setPosition(0, y - 115, 0);
    this.notices.prompt.setPosition(0, -y + h * .24, 0);
    this.placeNotices();
  }
  setVisible(visible: boolean) {
    this.root.active = visible;
  }
  get streakCount() {
    return this.feedback.streakCount;
  }
  recordKills(total: number) {
    this.feedback.trackKills(total);
    this.kills.kills.string = String(total);
    this.updateStreak();
  }
  setPortrait(frame: SpriteFrame, trainerName = this.words.trainer) {
    this.vitals.portrait.spriteFrame = pixelArt(frame);
    this.vitals.trainer.string = trainerName;
  }
  setElement(frame: SpriteFrame) {
    this.vitals.type.spriteFrame = pixelArt(frame);
    this.skills.type.spriteFrame = frame;
    this.skills.ultIcon.spriteFrame = frame;
  }

  status(bag: Inventory, prompt: string, modal: boolean, dt: number, displayDt = dt) {
    const health = Math.max(0, Math.min(1, bag.hp / bag.maxHp));
    this.feedback.advance(dt, health, displayDt);
    this.vitals.hp.string = Math.ceil(bag.hp) + ' / ' + bag.maxHp;
    this.vitals.level.string = this.words.levelMark + ' ' + bag.level;
    this.inventory.gold.string = String(bag.gold);
    const grade = health < H.hpLow ? 2 : health < H.hpMid ? 1 : 0;
    const fill = Math.round(133 * health), lag = Math.round(133 * this.feedback.hpLag);
    const key = fill + '/' + lag + '/' + grade;
    if (key !== this.hpKey) {
      this.hpKey = key;
      const g = this.vitals.bar;
      g.clear();
      const [light, middle, dark] = hpPalette[grade];
      rounded(g, -68, -5.5, 136, 11, 5.5, '#4a4068');
      rounded(g, -66.5, -4, lag, 8, 4, '#ff5a6a');
      rounded(g, -66.5, -4, fill, 8, 4, dark);
      rounded(g, -66, -2, Math.max(0, fill - 1), 6, 3, middle);
      rounded(g, -64.5, 1, Math.max(0, fill - 4), 2, 1, light);
    }
    const xp = Math.round(360 * Math.min(1, bag.xp / bag.xpNext));
    if (xp !== this.xpValue) {
      this.xpValue = xp;
      const g = this.vitals.ring, count = Math.ceil(xp / 12);
      g.clear(); g.lineWidth = 5;
      for (let i = 0; i < count; i++) {
        const mix = i / Math.max(1, count - 1);
        // Original conic XP gradient spans #3a8cff to #5ad8ff across the earned arc.
        g.strokeColor = new Color(Math.round(58 + 32 * mix), Math.round(140 + 76 * mix), 255);
        const a = Math.PI / 2, step = (xp / 360 * 2 * Math.PI) / count;
        g.arc(0, 0, 33, a - i * step, a - (i + 1) * step, false);
        g.stroke();
      }
    }
    this.updateItems(bag);
    this.setPrompt(prompt, modal);
    this.updateNotices();
  }

  combatStatus(name: string, elementName: string, skill: string, bag: Inventory, kills: number,
    weapon: Weapon, director: SpawnDirector) {
    this.vitals.typeName.string = elementName;
    this.skills.name.string = name + ' · ' + this.words.moves;
    this.skills.skill.string = skill;
    this.skills.skillLevel.string = this.words.levelMark + ' ' + weapon.level;
    this.recordKills(kills);
    const tint = elementColors[elementName] ?? elementColors['一般'];
    if (tint !== this.skillTint) {
      this.skillTint = tint;
      const g = this.skills.tone;
      g.clear();
      rounded(g, -26.5, -25.5, 53, 51, 11, tint);
      rounded(g, -24, 7, 48, 16, 7, '#ffffff80');
      this.setUltimate(this.charge, this.hasUltimate);
    }
    const covered = Math.round(49 * Math.max(0, Math.min(1, weapon.cooldown / weapon.cooldownPeriod)));
    if (covered !== this.cooldownHeight) {
      this.cooldownHeight = covered;
      this.skills.cooldown.clear();
      rounded(this.skills.cooldown, -25.5, -24.5, 51, covered, 8, '#140e2880');
    }
    const danger = dangerMeter(director.hpMultiplier(bag.stat('difficulty', 1)), director.damageMultiplier,
      bag.stat('enemyAmount', 1), bag.stat('enemySpeed', 1));
    const points = Math.round(50 * danger.fraction), key = danger.tier + '/' + points;
    if (key !== this.dangerKey) {
      this.dangerKey = key;
      this.stage.grade.string = this.words['danger' + danger.tier];
      const g = this.stage.meter;
      g.clear();
      H.dangerColors.forEach((color, i) => {
        const x = -34 + i * 10;
        rounded(g, x, -3, 8.5, 6, 2.5, '#e6e3ef');
        const fraction = i < danger.tier ? 1 : i === danger.tier ? points / 50 : 0;
        rounded(g, x, -3, 8.5 * fraction, 6, 2.5, color);
      });
    }
  }

  setUltimate(charge: number, available: boolean) {
    this.charge = Math.max(0, Math.min(1, charge));
    this.hasUltimate = available;
    const steps = Math.round(this.charge * 180), tint = this.skillTint || '#a99ab6';
    const ready = available && this.charge >= 1, key = steps + '/' + ready + '/' + available + tint;
    if (this.ultimateKey === key) return;
    this.ultimateKey = key;
    if (this.nativeLayout) this.root.parent!.emit('touch-ultimate-charge', this.charge, available);
    this.skills.ultIcon.node.active = available;
    this.skills.charge.string = !available ? this.words.unavailable : ready ? this.words.ready : Math.floor(this.charge * 100) + '%';
    const g = this.skills.medallion;
    g.clear();
    disc(g, 1, -2.5, 31, '#241c35a0'); disc(g, 0, 0, 31, white);
    disc(g, 0, 0, 28.5, available ? '#3a3456' : '#a5a0b0');
    progressArc(g, 26.5, available ? steps / 180 : 0, 4, tint);
    disc(g, 0, 0, 23.5, ready ? '#54415a' : plum);
    if (!available) rounded(g, -5, 5, 10, 2, 1, '#c3bece');
  }

  guardianStatus(b: BossBrain, e: Enemy | undefined, name: string, skill: string, elapsed: number) {
    const fighting = b.state === 'intro' || b.state === 'fight', portal = b.state === 'portal';
    this.stage.zone.string = portal ? this.words.portalOpen : fighting ? this.words.guardianFight
      : this.words.zone.replace('{n}', String(BOSS.stage));
    this.stage.clock.string = clockText(fighting || portal ? b.fightTime : Math.max(0, Math.ceil(BOSS.deadline - elapsed)));
    const active = !!e && fighting;
    if (this.guardian.node.active !== active) {
      this.guardian.node.active = active;
      this.placeNotices();
    }
    if (!active || !e) return;
    const g = this.guardian;
    g.name.string = name;
    g.tag.string = this.words.guardian + ' · ' + e.element;
    g.fury.active = b.enraged;
    let sub = this.words.phase.replace('{n}', String(b.phase));
    if (b.move && b.moveTime > 0) sub += '  ·  ' + (b.move === 'signature' ? skill : this.words[b.move]);
    if (b.damageTaken > 1.00001) sub += '  ·  ' + this.words.exhausted;
    g.move.string = sub;
    g.hp.string = Math.max(0, Math.ceil(e.hp)) + ' / ' + Math.ceil(e.maxHp);
    const fill = Math.round(304 * Math.max(0, Math.min(1, e.hp / e.maxHp))), key = fill + '/' + b.enraged;
    if (key === this.bossKey) return;
    this.bossKey = key;
    g.bar.clear();
    rounded(g.bar, -153, -6, 306, 12, 6, '#2e2848');
    rounded(g.bar, -152, -4.5, fill, 9, 4.5, '#d8204a');
    rounded(g.bar, -151.5, -2, Math.max(0, fill - 1), 6, 3, '#ff4a6e');
    rounded(g.bar, -150.5, 1.5, Math.max(0, fill - 3), 2.5, 1.25, '#ff9ab4');
    for (const phase of BOSS.phases) rounded(g.bar, -152 + 304 * phase - 1.3, -5.5, 2.6, 11, 1, '#ffffffe6');
  }

  guardianBanner(title?: string, detail = '') {
    this.feedback.showBanner(title, detail);
    if (title) {
      const n = this.notices;
      n.title.string = title;
      n.sub.string = detail;
      n.detail.active = !!detail;
      const half = Math.min(174, Math.max(96, 28 + textWidth(title, 25) / 2));
      const g = n.band;
      const color = title === this.words.fury ? '#aa4156' : title === this.words.guardianDefeated ? '#36795a' : '#665077';
      g.clear();
      g.fillColor = new Color(color); g.strokeColor = new Color('#f4e1b9'); g.lineWidth = 2;
      g.moveTo(-half + 6, 21); g.lineTo(half, 21); g.lineTo(half - 6, -21); g.lineTo(-half, -21); g.close();
      g.fill(); g.stroke();
    }
    this.updateNotices();
  }
  toast(message: string) {
    this.feedback.toast(message);
    this.updateNotices();
  }

  private updateItems(bag: Inventory) {
    let key = '';
    for (const [id, count] of bag.stacks) key += id + '/' + count + ';';
    if (key === this.inventoryKey) return;
    this.inventoryKey = key;
    const cells = this.inventory.cells;
    for (const old of [...cells.children]) { old.removeFromParent(); old.destroy(); }
    const stacks = Array.from(bag.stacks);
    for (let i = 0; i < Math.max(3, stacks.length); i++) {
      const stack = stacks[i], item = stack && bag.items.find((it) => it.id === stack[0]);
      const x = -17 - 36 * (i % 6), y = 17 + 36 * Math.floor(i / 6);
      const cell = item ? surface(cells, 'InventorySlot-' + i, x, y, 32, 32, 8)
        : emptySlot(cells, 'InventorySlot-' + i, x, y, 32, 32, 8);
      if (item) {
        const rarity = graphics(cell, 'Rarity', 0, -11, 22, 3);
        rounded(rarity, -11, -1.5, 22, 3, 1.5, REWARDS.rarityColors[item.rarity]);
        icon(cell, item.icon, 0, 1);
        if (stack[1] > 1) {
          const badge = surface(cell, 'Stack', 10, -9, 18, 14, 6, plum, plum);
          lettering(badge, 'Count', String(stack[1]), 0, 0, 16, 10, white);
        }
      }
      click(cell, this.openBag);
    }
  }
  private setPrompt(text: string, modal: boolean) {
    const n = this.notices;
    n.prompt.active = !!text && !modal;
    if (!n.prompt.active || n.promptText.string === text) return;
    n.promptText.string = text;
    const width = Math.min(382, 54 + textWidth(text, 15));
    n.base.clear();
    rounded(n.base, -width / 2 + 1, -21, width, 38, 19, '#241c35a0');
    rounded(n.base, -width / 2, -19, width, 38, 19, white);
    n.key.setPosition(-width / 2 + 19, 0, 0);
    n.promptText.node.getComponent(UITransform)!.setContentSize(width - 46, 26);
    n.promptText.node.setPosition(16, 0, 0);
  }
  private updateStreak() {
    const value = this.feedback.shownStreak, k = this.kills;
    k.streak.active = value > 0;
    if (!value) return;
    const steps = Math.ceil(24 * this.feedback.streakFraction), key = value + '/' + steps;
    if (key === this.streakKey) return;
    this.streakKey = key;
    const tier = H.streakSteps.filter((threshold) => value >= threshold).length;
    const color = ['#ffffff', '#ffe14a', '#ffa53a', '#ff5a6a', '#ff8ae8'][tier];
    k.count.string = '×' + value;
    k.count.color = new Color(color);
    k.life.clear();
    rounded(k.life, -42, -1.5, 84, 3, 1.5, '#6e637b');
    rounded(k.life, -42, -1.5, 84 * steps / 24, 3, 1.5, color);
  }
  private placeNotices() {
    const x = this.width / 2, y = this.height / 2;
    this.mapVisible = this.minimapHost.active;
    const mapBottom = this.mapVisible ? 12 + MINIMAP.diameter * this.minimapHost.scale.y + 8 : 12;
    if (this.nativeLayout) {
      const scale = this.inventory.node.scale.x;
      this.kills.node.setScale(scale, scale, 1);
      this.kills.streak.setScale(scale, scale, 1);
      const left = -x + 7, top = y - 83 * scale - 17;
      this.kills.node.setPosition(left + 140 * scale, top, 0);
      this.kills.streak.setPosition(left + 54 * scale, top - 36 * scale, 0);
    } else {
      this.kills.node.setPosition(x - 69, y - mapBottom - 13, 0);
      this.kills.streak.setPosition(x - 69, y - mapBottom - 50, 0);
    }
    const fromTop = this.guardian.node.active ? 157 : 87;
    this.notices.banner.setPosition(0, y - fromTop - 30, 0);
    this.notices.toasts.setPosition(0, y - fromTop - (this.notices.banner.active ? 85 : 13), 0);
  }
  private updateNotices() {
    const n = this.notices, state = this.feedback;
    if (n.banner.active !== !!state.banner || this.mapVisible !== this.minimapHost.active) {
      n.banner.active = !!state.banner;
      this.placeNotices();
    }
    if (state.banner) {
      const remaining = state.banner.until - state.time;
      const entering = Math.min(1, (BOSS.bannerSeconds - remaining) / .17);
      n.opacity.opacity = Math.round(255 * Math.min(1, remaining / .3, .3 + .7 * entering));
      const scale = .96 + .04 * entering;
      n.banner.setScale(scale, scale, 1);
    }
    for (let i = 0; i < n.rows.length; i++) {
      const row = n.rows[i], notice = state.notices[i];
      row.node.active = !!notice;
      if (!notice) continue;
      if (row.text.string !== notice.text) {
        row.text.string = notice.text;
        const w = Math.min(380, 29 + textWidth(notice.text, 13));
        row.text.node.getComponent(UITransform)!.setContentSize(w - 18, 23);
        row.plate.clear();
        rounded(row.plate, -w / 2 + 1, -14, w, 26, 13, '#241c3588');
        rounded(row.plate, -w / 2, -12, w, 26, 13, paper);
      }
      row.opacity.opacity = Math.round(255 * Math.min(1, (notice.until - state.time) / .22));
    }
    this.updateStreak();
  }
}
