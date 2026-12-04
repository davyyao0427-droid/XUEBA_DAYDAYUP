import { AUDIO } from '../core/Constants';
import type { SfxVoice } from '../core/Sfx';

/** Schedules a score on either the live mixer or an OfflineAudioContext used by the WAV exporter. */
export class WebAudioSynth {
  private readonly context: BaseAudioContext;
  private readonly destination: AudioNode;
  private readonly limit: number;
  private readonly random: () => number;
  private readonly noise: AudioBuffer;
  private active = new Map<AudioScheduledSourceNode, () => void>();

  constructor(context: BaseAudioContext, destination: AudioNode, limit: number, random = Math.random) {
    this.context = context;
    this.destination = destination;
    this.limit = limit;
    this.random = random;
    this.noise = context.createBuffer(1, Math.ceil(context.sampleRate * AUDIO.noiseSeconds), context.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
  }

  play(voices: readonly SfxVoice[], time = this.context.currentTime) {
    const ctx = this.context, envelope = AUDIO.envelope;
    let count = 0;
    for (const voice of voices) {
      if (this.active.size >= this.limit) break;
      const start = time + voice.delay, end = start + voice.duration;
      const gain = ctx.createGain();
      let source: AudioScheduledSourceNode;
      let filter: BiquadFilterNode | undefined;
      if (voice.kind === 'tone') {
        const osc = ctx.createOscillator();
        osc.type = voice.wave;
        osc.frequency.setValueAtTime(voice.hz, start);
        if (voice.end) osc.frequency.exponentialRampToValueAtTime(Math.max(envelope.minHz, voice.hz * voice.end), end);
        gain.gain.setValueAtTime(envelope.floor, start);
        gain.gain.exponentialRampToValueAtTime(Math.max(envelope.minLevel, voice.level), start + voice.attack);
        osc.connect(gain);
        source = osc;
      } else {
        const buffer = ctx.createBufferSource();
        buffer.buffer = this.noise;
        filter = ctx.createBiquadFilter();
        filter.type = voice.filter;
        filter.frequency.setValueAtTime(voice.hz, start);
        if (voice.end) filter.frequency.exponentialRampToValueAtTime(Math.max(envelope.minCutoff, voice.hz * voice.end), end);
        gain.gain.setValueAtTime(voice.level, start);
        buffer.connect(filter);
        filter.connect(gain);
        source = buffer;
      }
      gain.gain.exponentialRampToValueAtTime(envelope.floor, end);
      gain.connect(this.destination);
      const disconnect = () => {
        source.onended = null;
        source.disconnect();
        filter?.disconnect();
        gain.disconnect();
        this.active.delete(source);
      };
      this.active.set(source, disconnect);
      source.onended = disconnect;
      if (voice.kind === 'noise') (source as AudioBufferSourceNode).start(start, this.random() * AUDIO.noiseOffset);
      else source.start(start);
      source.stop(end + envelope.stopTail);
      count++;
    }
    return count;
  }

  destroy() {
    for (const [source, disconnect] of this.active) {
      source.stop();
      disconnect();
    }
  }
}
