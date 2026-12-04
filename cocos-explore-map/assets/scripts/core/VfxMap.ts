/** The first variant is used when an override changes only the archetype. */
export const SKILL_RECIPES = {
  钢: { strike: ['edge-arc', 'fang-spark'], beam: ['twin-ray'], nova: ['heavy-fall'], spin: ['gear-spin'] },
  土: {
    nova: ['fault-rings', 'dust-rings'],
    bolt: ['mud-glob', 'stone-shard'],
    smite: ['falling-stone', 'rising-spike'],
    dash: ['dust-charge'],
  },
  雷: {
    chain: ['fork-link', 'sky-link'],
    nova: ['radial-arcs', 'echo-arcs'],
    bolt: ['charged-orb'],
    beam: ['charge-ray'],
  },
  水: {
    bolt: ['water-beads', 'foam-glob', 'ice-shard', 'skip-stone', 'mud-glob'],
    beam: ['pressure-stream', 'ice-ray'],
    wave: ['foam-crest', 'frost-front'],
    vortex: ['tide-spiral', 'frost-ring'],
  },
  一般: {
    dash: ['dust-charge', 'swift-streaks'],
    strike: ['feather-arc'],
    nova: ['resonant-rings', 'ground-slam'],
    homing: ['guiding-stars'],
  },
} as const;

export type Element = keyof typeof SKILL_RECIPES;
type KeysOfUnion<T> = T extends unknown ? keyof T : never;
export type Archetype = KeysOfUnion<(typeof SKILL_RECIPES)[Element]>;
export type Skill = { no: number; element: Element; skillName: string; archetype: Archetype; variant: string };
export type SkillOverride = Partial<Pick<Skill, 'archetype' | 'variant'>>;
export type VfxMapData = {
  version: number;
  companions: Record<string, Skill>;
  overrides: Record<string, SkillOverride>;
};

function variants(element: Element, archetype: Archetype): readonly string[] {
  const choices = SKILL_RECIPES[element];
  if (!choices || !Object.prototype.hasOwnProperty.call(choices, archetype)) return [];
  return (choices as Record<string, readonly string[]>)[archetype];
}

/** Resolves the mapping at use time so editing `overrides` in the bundle takes effect immediately. */
export function resolveSkill(map: VfxMapData, no: number): Skill {
  const entry = map.companions[no];
  if (
    !entry ||
    entry.no !== no ||
    !entry.skillName ||
    !variants(entry.element, entry.archetype).includes(entry.variant)
  ) {
    throw new Error(`精灵 ${no} 的技能映射无效`);
  }
  if (!Object.prototype.hasOwnProperty.call(map.overrides, no)) return entry;
  const patch = map.overrides[no];
  if (
    !patch ||
    typeof patch !== 'object' ||
    Array.isArray(patch) ||
    Object.keys(patch).some((k) => k !== 'archetype' && k !== 'variant')
  ) {
    throw new Error(`精灵 ${no} 的 overrides 仅支持 archetype 和 variant`);
  }
  const archetype = patch.archetype === undefined ? entry.archetype : patch.archetype;
  const choices = variants(entry.element, archetype);
  const variant =
    patch.variant === undefined ? (archetype === entry.archetype ? entry.variant : choices[0]) : patch.variant;
  if (!choices.includes(variant)) throw new Error(`精灵 ${no} 不支持 ${archetype}/${String(variant)}`);
  return { ...entry, archetype, variant };
}
