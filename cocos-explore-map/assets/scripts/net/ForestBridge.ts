// Wire format shared with the Android game process. The host consumes its private
// launch file once. Keep the session in memory and never echo raw bridge data.
import { TRAINERS, type Skin, type Trainer } from '../core/Loadout';

export type GameEntry = 'forest' | 'plaza';

export function gameEntry(value: unknown): GameEntry {
  if (value === undefined || value === null || value === 'forest') return 'forest';
  if (value === 'plaza') return value;
  throw new Error('游戏入口无效');
}

export type ForestLaunch = {
  entry?: GameEntry;
  userId: string; session: string; apiBase: string; trainerId: Trainer; skinId: Skin;
  activeSprite: { cardNo: number; level: number };
  deviceTier: 'low' | 'medium' | 'high';
  displayDensity?: number;
  authMode?: 'local' | 'bearer';
  balls?: { advanced: number; master: number };
  safeArea: { left: number; top: number; right: number; bottom: number };
  locale: string; buildInfo: string;
};
export type QuitReason = 'normal' | 'exit' | 'study';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parse(text: string): unknown {
  // Engine JSON.parse errors can contain excerpts of the input.
  try { return JSON.parse(text); }
  catch { throw new Error('森林启动或桥接数据格式无效'); }
}

export function decodeLaunch(text: string): ForestLaunch {
  const v = parse(text);
  if (!object(v) || 'tutorial' in v || ![v.userId, v.session, v.apiBase, v.locale, v.buildInfo].every(
    text => typeof text === 'string' && text.trim().length > 0) ||
    typeof v.trainerId !== 'string' || !Object.prototype.hasOwnProperty.call(TRAINERS, v.trainerId) ||
    !['classic', 'knight'].includes(String(v.skinId)) || !['low', 'medium', 'high'].includes(String(v.deviceTier)) ||
    !object(v.activeSprite) || ![v.activeSprite.cardNo, v.activeSprite.level].every(
      n => typeof n === 'number' && Number.isSafeInteger(n) && n > 0) || !object(v.safeArea)) {
    throw new Error('森林启动参数无效');
  }
  if (v.entry !== undefined && v.entry !== 'forest' && v.entry !== 'plaza') throw new Error('游戏入口无效');
  if (v.displayDensity !== undefined &&
      (typeof v.displayDensity !== 'number' || !Number.isFinite(v.displayDensity) || v.displayDensity <= 0)) {
    throw new Error('森林显示密度无效');
  }
  if (v.authMode !== undefined && v.authMode !== 'local' && v.authMode !== 'bearer') throw new Error('森林登录方式无效');
  if (v.balls !== undefined && (!object(v.balls) || ![v.balls.advanced, v.balls.master].every(
    n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0))) throw new Error('森林球数无效');
  const area = v.safeArea;
  if (!['left', 'top', 'right', 'bottom'].every(key => typeof area[key] === 'number' && Number.isSafeInteger(area[key]) && Number(area[key]) >= 0)) {
    throw new Error('森林安全区无效');
  }
  return v as ForestLaunch;
}

export function createForestBridge(dispatch: (json: string) => string) {
  function send(method: string, params: object) {
    const reply = parse(dispatch(JSON.stringify({ method, params })));
    if (!object(reply) || reply.ok !== true || !Object.prototype.hasOwnProperty.call(reply, 'result')) {
      throw new Error('森林原生桥调用失败：' + method);
    }
    return reply.result;
  }
  return {
    refreshSession() {
      const session = send('refreshSession', {});
      if (typeof session !== 'string' || !session) throw new Error('森林会话刷新失败');
      return session;
    },
    quitGame(reason: QuitReason, runId: string | null) { send('quitGame', { reason, runId }); },
    reportEvent(name: string, params: Record<string, unknown>) { send('reportEvent', { name, params }); },
    vibrate(ms: number) { send('vibrate', { ms }); },
    setScreenAwake(on: boolean) { send('setScreenAwake', { on }); },
  };
}
