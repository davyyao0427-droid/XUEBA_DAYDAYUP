// Native Pc (mulberry32). Each consumer owns its sequence so idle trips do not affect map placement.
export class Pc {
  private state: number;
  constructor(seed: number) { this.state = (seed >>> 0) || 2654435769; }

  next(): number {
    this.state = (this.state + 1831565813) >>> 0;
    let value = Math.imul(this.state ^ (this.state >>> 15), this.state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number) { return min + (max - min) * this.next(); }
}
