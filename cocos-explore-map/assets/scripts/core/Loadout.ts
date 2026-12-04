import { LOADOUT } from './Constants';

export const TRAINERS = { blue: '蓝色男孩', orange: '橙色女孩', green: '绿色男孩', purple: '紫色女孩' } as const;
export type Trainer = keyof typeof TRAINERS;
export type Skin = 'classic' | 'knight';
export type Selection = { trainer: Trainer; skin: Skin; companion: number };
export type ChoiceResult = { selection: Selection; warning?: string };
export type Roster = { has(no: number): boolean };

export const defaultSelection: Readonly<Selection> = { trainer: 'blue', skin: 'classic', companion: LOADOUT.defaultCompanion };

export function fallback(reason: string): ChoiceResult {
  return { selection: { ...defaultSelection }, warning: reason + '，已使用默认搭档' };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function trainerId(value: unknown): value is Trainer {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TRAINERS, value);
}
function skinId(value: unknown): value is Skin {
  return value === 'classic' || value === 'knight';
}

/** Resolve the whole selection together so a failed response never mixes two loadouts. */
export function parseLoadout(data: unknown, roster: Roster): ChoiceResult {
  if (!record(data) || data.version !== LOADOUT.version || !record(data.trainer) || !record(data.companion))
    return fallback('选择数据格式错误');
  const { id, ownedSkins, equippedSkin } = data.trainer;
  if (!trainerId(id) || !Array.isArray(ownedSkins) || !ownedSkins.every(skinId)
    || (equippedSkin != null && !skinId(equippedSkin))) return fallback('训练家或时装数据无效');
  const no = data.companion.no;
  if (typeof no !== 'number' || !Number.isSafeInteger(no)) return fallback('精灵编号格式错误');
  if (!roster.has(no)) return fallback('精灵编号不在本地目录中');
  const skin = skinId(equippedSkin) ? equippedSkin : ownedSkins.includes('knight') ? 'knight' : 'classic';
  return { selection: { trainer: id, skin, companion: no } };
}

export function mockSelection(params: URLSearchParams, roster: Roster): ChoiceResult {
  const sprite = params.get('sprite');
  const knight = params.get('knight');
  if (knight !== null && knight !== '0' && knight !== '1') return fallback('骑士装参数无效');
  return parseLoadout({
    version: LOADOUT.version,
    trainer: { id: params.get('trainer') ?? defaultSelection.trainer, ownedSkins: knight === '1' ? ['classic', 'knight'] : ['classic'] },
    companion: { no: sprite === null ? defaultSelection.companion : /^\d+$/.test(sprite) ? Number(sprite) : undefined },
  }, roster);
}
