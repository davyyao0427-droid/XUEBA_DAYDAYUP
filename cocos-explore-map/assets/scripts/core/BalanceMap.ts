import { TERRAIN } from './Constants';

// Capture terrain generation defaults before any scene applies its configuration.
const terrainDefaults: Record<string, number> = { ...TERRAIN };

export function balanceMapKey(values: Record<string, number>): string {
  const entries = Object.entries(values).filter(([key, value]) =>
    key.startsWith('TERRAIN.') && value !== terrainDefaults[key.slice(8)]);
  return JSON.stringify(entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

/** A short, filesystem-safe resource name. The full key is checked again on load. */
export function balanceMapName(key: string): string {
  if (key === '[]') return 'forest_1234_third';
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return 'forest_balance_' + (hash >>> 0).toString(16).padStart(8, '0');
}
