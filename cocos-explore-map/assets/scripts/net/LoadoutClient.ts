import { androidForest, forestLaunch } from './AndroidForest';
import { PREVIEW } from 'cc/env';
import { LOADOUT } from '../core/Constants';
import { defaultSelection, fallback, mockSelection, parseLoadout, type ChoiceResult, type Roster } from '../core/Loadout';

// Creator writes the mode into the entry page at build time. Preview has no build template.
export const EXPLORE_MODE = androidForest ? 'native' : PREVIEW || document.documentElement.dataset.exploreMode === 'mock' ? 'mock' : 'server';

export async function initialLoadout(roster: Roster): Promise<ChoiceResult> {
  if (androidForest) {
    const data = forestLaunch();
    if (!data) return { selection: { ...defaultSelection } };
    if (!roster.has(data.activeSprite.cardNo)) throw new Error('出战精灵不在森林名录中');
    return { selection: { trainer: data.trainerId, skin: data.skinId, companion: data.activeSprite.cardNo } };
  }
  if (EXPLORE_MODE === 'mock') return mockSelection(new URLSearchParams(location.search), roster);
  const request = new AbortController();
  const timer = window.setTimeout(() => request.abort(), LOADOUT.timeoutMs);
  try {
    const response = await fetch('/api/explore/loadout', {
      credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', referrerPolicy: 'same-origin', signal: request.signal,
    });
    if (!response.ok) return fallback('选择接口返回 HTTP ' + response.status);
    return parseLoadout(await response.json(), roster);
  } catch (error) {
    return fallback(error instanceof SyntaxError ? '选择接口返回了无效 JSON' : '选择接口暂时无法连接');
  } finally {
    window.clearTimeout(timer);
  }
}
