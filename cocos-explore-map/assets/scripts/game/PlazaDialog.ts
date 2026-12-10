export type PlazaAction = 'return' | 'match' | 'retry' | 'startForest' | 'reenter' | 'dismiss';
export type PlazaDialogKind = 'unavailable' | 'disconnected' | 'replaced' | 'idle' | 'timeUp' |
  'outOfWindow' | 'draining' | 'matching' | 'entryDenied' | 'matchDenied';
export type PlazaLimit = 'STRICT_DAY' | 'OUT_OF_WINDOW' | 'FUN_TIME_USED_UP' | 'STUDY_FIRST';

export type PlazaDenial = PlazaLimit | 'BANNED' | 'FEATURE_NOT_AVAILABLE' | 'needLogin' | 'denied';

type Choice = { caption: string; action: PlazaAction };
const retry: Choice = { caption: 'retry', action: 'retry' };
const startForest: Choice = { caption: 'plazaDirectStart', action: 'startForest' };
const acknowledge: Choice = { caption: 'plazaOkay', action: 'return' };
const dialogs: Record<Exclude<PlazaDialogKind, 'matchDenied' | 'entryDenied'>, { message: string; choices: Choice[] }> = {
  unavailable: { message: 'plazaUnavailable', choices: [retry, startForest] },
  disconnected: { message: 'plazaDisconnected', choices: [retry, startForest] },
  replaced: { message: 'plazaReplaced', choices: [acknowledge] },
  idle: { message: 'plazaIdle', choices: [
    { caption: 'plazaReenter', action: 'reenter' }, { caption: 'return', action: 'return' },
  ] },
  timeUp: { message: 'plazaTimeUp', choices: [acknowledge] },
  outOfWindow: { message: 'OUT_OF_WINDOW', choices: [acknowledge] },
  matching: { message: 'plazaMatching', choices: [] },
  draining: { message: 'plazaDraining', choices: [] },
};

export function plazaDialog(kind: PlazaDialogKind, limit?: PlazaDenial) {
  if (kind === 'entryDenied') return { message: limit ?? 'denied', choices: [acknowledge] };
  if (kind === 'matchDenied') {
    if (!limit) throw new Error('matchDenied requires a parent-limit reason');
    return { message: limit, choices: [{ caption: 'plazaOkay', action: 'dismiss' as const }] };
  }
  return dialogs[kind];
}
