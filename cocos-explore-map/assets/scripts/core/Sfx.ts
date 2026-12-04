import { AUDIO, SFX_TUNING } from './Constants';
import type { Element } from './VfxMap';

export type SfxName = keyof typeof AUDIO.recipes;
type Wave = 'sine' | 'square' | 'triangle' | 'sawtooth';
type Filter = 'lowpass' | 'bandpass' | 'highpass';
export type SfxOptions = {
  element?: Element;
  strength?: number;
  effectiveness?: number;
  critical?: boolean;
  mega?: boolean;
  count?: number;
  duration?: number;
  pitches?: readonly number[];
  spacing?: number;
  extended?: boolean;
};
type Gate = (key: string, minGap: number) => boolean;
type SfxWriter = {
  tone(hz: number, duration: number, wave: Wave, level: number, end?: number, delay?: number, attack?: number): void;
  noise(duration: number, level: number, hz: number, filter?: Filter, delay?: number, end?: number): void;
  notes(pitches: readonly number[], spacing: number, duration: number, wave: Wave, level: number,
    delay?: number, end?: number, attack?: number): void;
  random: () => number;
  ok: Gate;
};
export type SfxRecipe = (writer: SfxWriter, options: SfxOptions) => void;
type Envelope = { hz: number; duration: number; level: number; end: number; delay: number };
export type SfxVoice = Envelope & ({ kind: 'tone'; wave: Wave; attack: number } | { kind: 'noise'; filter: Filter });

export class SfxLimiter {
  private last = new Map<string, number>();

  ok(key: string, minGap: number, now: number) {
    const previous = this.last.get(key);
    if (previous !== undefined && now - previous < minGap) return false;
    this.last.set(key, now);
    return true;
  }
}

/** Produces the same timed score for live WebAudio and offline rendering. All times are relative. */
export function scoreSound(name: SfxName, options: SfxOptions = {}, random = Math.random, ok: Gate = () => true) {
  const settings = SFX_TUNING[name];
  const voices: SfxVoice[] = [];
  if (settings.gain === 0) return voices;
  const tone: SfxWriter['tone'] = (hz, duration, wave, level, end = 0, delay = 0, attack = AUDIO.envelope.attack) => {
    voices.push({ kind: 'tone', hz: hz * settings.pitch, duration: duration * settings.duration, wave,
      level: level * settings.gain, end, delay: delay * settings.duration, attack: attack * settings.duration });
  };
  const writer: SfxWriter = {
    tone, random, ok,
    noise(duration, level, hz, filter = 'lowpass', delay = 0, end = 0) {
      voices.push({ kind: 'noise', hz: hz * settings.pitch, duration: duration * settings.duration,
        level: level * settings.gain, end, delay: delay * settings.duration, filter });
    },
    notes(pitches, spacing, duration, wave, level, delay = 0, end = 1, attack = AUDIO.envelope.attack) {
      pitches.forEach((hz, i) => tone(hz, duration, wave, level, end, delay + i * spacing, attack));
    },
  };
  AUDIO.recipes[name](writer, options);
  return voices;
}
