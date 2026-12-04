import { AUDIO, CAMERA } from './Constants';

export type ExploreSettings = {
  fov: number; master: number; music: number; sfx: number;
  showMinimap: boolean; mapNorthUp: boolean;
};

/** Each preference can be restored independently from older or partial local storage. */
export function readSettings(saved: unknown): ExploreSettings {
  const values = (saved && typeof saved === 'object' ? saved : {}) as Partial<ExploreSettings>;
  function bounded(value: unknown, fallback: number, min: number, max: number) {
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, value)) : fallback;
  }
  return {
    fov: Math.round(bounded(values.fov, CAMERA.fov, CAMERA.fovMin, CAMERA.fovMax)),
    master: bounded(values.master, AUDIO.volumes.master, 0, 1),
    music: bounded(values.music, AUDIO.volumes.music, 0, 1),
    sfx: bounded(values.sfx, AUDIO.volumes.sfx, 0, 1),
    showMinimap: typeof values.showMinimap === 'boolean' ? values.showMinimap : true,
    mapNorthUp: typeof values.mapNorthUp === 'boolean' ? values.mapNorthUp : false,
  };
}
