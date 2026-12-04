import type { ForestLaunch } from '../net/ForestBridge';

export type ShadowQuality = 'off' | 'flat' | 'terrain';

// C35. Forest shadows are contact decals. The high preset follows terrain slope.
const profiles = {
  low: { scale: 0.7, shadow: 'off', limit: 12 },
  medium: { scale: 0.85, shadow: 'flat', limit: 24 },
  high: { scale: 1, shadow: 'terrain', limit: 40 },
} as const;

// The four combat pools and the interaction bursts share one live budget per scene.
export class ParticleBudget {
  readonly limit: number;
  private live = 0;

  constructor(limit: number) { this.limit = limit; }

  reserve() {
    if (this.live >= this.limit) return false;
    this.live++;
    return true;
  }
  release(count = 1) { this.live -= count; }
}

export function mobileQuality(tier: ForestLaunch['deviceTier']) {
  const { scale, shadow, limit } = profiles[tier];
  return { scale, shadow, particles: new ParticleBudget(limit) };
}
