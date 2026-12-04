import { BOSS, HUD_FEEDBACK as H } from './Constants';

export function dangerMeter(hp: number, damage: number, amount: number, speed: number) {
  const danger = H.dangerScale * Math.log2(Math.max(1, hp * damage * amount * speed * speed));
  let tier = 0;
  while (tier + 1 < H.dangerBands.length && danger >= H.dangerBands[tier + 1]) tier++;
  const start = H.dangerBands[tier], end = H.dangerBands[tier + 1] ?? start + H.finalDangerSpan;
  return { tier, fraction: Math.min(1, (danger - start) / (end - start)) };
}

export class HudFeedback {
  readonly notices: { text: string; until: number }[] = [];
  banner?: { title: string; detail: string; until: number };
  time = 0;
  hpLag = 1;
  private hpHold: number = H.hpHold;
  private kills = 0;
  private streak = 0;
  private streakLeft = 0;

  get streakCount() {
    return this.streak;
  }
  get shownStreak() {
    return this.streak >= H.streakMinimum ? this.streak : 0;
  }
  get streakFraction() {
    return this.streakLeft / H.streakWindow;
  }
  toast(text: string) {
    if (!text) return;
    if (this.notices.length === H.toastLimit) this.notices.shift();
    this.notices.push({ text, until: this.time + H.toastSeconds });
  }
  showBanner(title?: string, detail = '') {
    this.banner = title ? { title, detail, until: this.time + BOSS.bannerSeconds } : undefined;
  }
  trackKills(kills: number) {
    if (kills > this.kills) {
      this.streak += kills - this.kills;
      this.streakLeft = H.streakWindow;
    } else if (kills < this.kills) {
      this.streak = 0;
      this.streakLeft = 0;
    }
    this.kills = kills;
  }
  advance(dt: number, hp: number, displayDt = dt) {
    this.time += displayDt;
    while (this.notices.length && this.notices[0].until <= this.time) this.notices.shift();
    if (this.banner && this.banner.until <= this.time) this.banner = undefined;
    this.streakLeft = Math.max(0, this.streakLeft - dt);
    if (!this.streakLeft) this.streak = 0;
    if (hp >= this.hpLag) {
      this.hpLag = hp;
      this.hpHold = H.hpHold;
    } else {
      const decay = Math.max(0, dt - this.hpHold);
      this.hpHold = Math.max(0, this.hpHold - dt);
      this.hpLag = Math.max(hp, this.hpLag - H.hpDecay * decay);
    }
  }
}
