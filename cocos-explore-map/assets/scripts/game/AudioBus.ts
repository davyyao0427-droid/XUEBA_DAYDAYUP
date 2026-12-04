import { _decorator, assetManager, AudioClip, Component, resources } from 'cc';
import { androidForest } from '../net/AndroidForest';
import { NativeForestAudio } from './NativeForestAudio';
import { AUDIO } from '../core/Constants';
import { scoreSound, SfxLimiter, type SfxName, type SfxOptions } from '../core/Sfx';
import type { Element } from '../core/VfxMap';
import { WebAudioSynth } from './WebAudioSynth';

const { ccclass } = _decorator;
export type AudioVolumes = { master: number; music: number; sfx: number };
export type MusicTrack = keyof typeof AUDIO.loops;
export interface CompanionVoice { play(companionNo: number): void }

type TrackVoice = { name: MusicTrack; source: AudioBufferSourceNode; gain: GainNode; started: number };
type MusicEvent = { from: MusicTrack | null; to: MusicTrack; at: number; loopStart: number; loopEnd: number;
  fadeOut: number; fadeIn: number };
type SfxEvent = { name: SfxName; at: number; voices: number; element?: Element };

@ccclass('AudioBus')
export class AudioBus extends Component {
  companionVoice: CompanionVoice = { play() {} };
  private volumes: AudioVolumes = { ...AUDIO.volumes };
  private ctx?: AudioContext;
  private master?: GainNode;
  private music?: GainNode;
  private sfx?: GainNode;
  private compressor?: DynamicsCompressorNode;
  private synth?: WebAudioSynth;
  private limiter = new SfxLimiter();
  private pendingIntro = false;
  private fieldTrack: MusicTrack | null = null;
  private wanted: MusicTrack | null = null;
  private loading: MusicTrack | null = null;
  private current: TrackVoice | null = null;
  private sources = new Set<TrackVoice>();
  private encoded = new Map<MusicTrack, Promise<ArrayBuffer>>();
  private request = 0;
  private retry?: number;
  private aborter?: AbortController;
  private nativeAudio?: NativeForestAudio;
  private disposed = false;
  private musicLog: MusicEvent[] = [];
  private sfxLog: SfxEvent[] = [];
  private lastError: string | null = null;

  onLoad() {
    if (androidForest) {
      this.nativeAudio = new NativeForestAudio(this.node);
      this.nativeAudio.volumes(this.volumes);
      return;
    }
    this.aborter = new AbortController();
    for (const event of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(event, this.unlock, true);
    window.addEventListener('pageshow', this.wake);
    window.addEventListener('focus', this.wake);
    document.addEventListener('visibilitychange', this.wake);
    if (navigator.userActivation?.hasBeenActive) this.unlock();
  }

  private wake = () => {
    if (this.ctx && !document.hidden) this.unlock();
  };

  unlock = () => {
    if (this.disposed) return;
    try {
      if (this.ctx?.state === 'closed') this.releaseGraph();
      if (!this.ctx) {
        const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Audio) throw new Error('WebAudio 不可用');
        const ctx = this.ctx = new Audio();
        this.compressor = ctx.createDynamicsCompressor();
        const c = AUDIO.compressor;
        this.compressor.threshold.value = c.threshold;
        this.compressor.ratio.value = c.ratio;
        this.compressor.attack.value = c.attack;
        this.compressor.release.value = c.release;
        this.compressor.connect(ctx.destination);
        this.master = ctx.createGain();
        this.master.connect(this.compressor);
        this.music = ctx.createGain();
        this.sfx = ctx.createGain();
        this.music.connect(this.master);
        this.sfx.connect(this.master);
        this.applyVolumes();
        const limit = window.matchMedia('(pointer: coarse)').matches ? AUDIO.voices.touch : AUDIO.voices.desktop;
        this.synth = new WebAudioSynth(ctx, this.sfx, limit);
        ctx.onstatechange = () => { if (ctx === this.ctx && ctx.state === 'running') this.ready(); };
      }
      const ctx = this.ctx;
      if (ctx.state === 'running') this.ready();
      else void ctx.resume().then(() => { if (ctx === this.ctx && ctx.state === 'running') this.ready(); })
        .catch((error) => { if (ctx === this.ctx) this.lastError = String(error); });
    } catch (error) {
      this.lastError = String(error);
    }
  };

  private ready() {
    this.syncTrack();
    if (this.pendingIntro) {
      this.pendingIntro = false;
      this.play('bossStart');
    }
  }

  setVolumes(values: Partial<AudioVolumes>) {
    for (const key of ['master', 'music', 'sfx'] as const) {
      const value = values[key];
      if (Number.isFinite(value)) this.volumes[key] = Math.max(0, Math.min(1, value!));
    }
    this.applyVolumes();
  }

  private applyVolumes() {
    this.nativeAudio?.volumes(this.volumes);
    if (!this.master || !this.sfx || !this.music) return;
    this.master.gain.value = this.volumes.master;
    this.sfx.gain.value = this.volumes.sfx * AUDIO.busGain.sfx;
    this.music.gain.value = this.volumes.music * AUDIO.busGain.music;
  }

  setScene(scene: 'menu' | 'field' | 'boss') {
    if (scene !== 'boss') this.endIntro();
    if (scene === 'menu') this.fieldTrack = null;
    if (scene === 'field') {
      this.fieldTrack ??= AUDIO.fieldTracks[Math.floor(Math.random() * AUDIO.fieldTracks.length)];
      this.playTrack(this.fieldTrack);
    } else this.playTrack(scene);
  }

  playTrack(name: MusicTrack) {
    if (this.disposed) return;
    if (this.wanted !== name) {
      this.wanted = name;
      this.request++;
      this.loading = null;
      this.lastError = null;
      this.clearRetry();
    }
    this.syncTrack();
  }

  private trackBytes(name: MusicTrack) {
    const cache = this.encoded, cached = cache.get(name);
    if (cached) return cached;
    // Resolve the bundle's actual native URL in both editor preview and hashed Web builds.
    const info = resources.getInfoWithPath('audio/music/' + name, AudioClip);
    if (!info) throw new Error('找不到音乐资源 ' + name);
    const url = assetManager.utils.getUrlWithUuid(info.uuid, { isNative: true, nativeExt: '.ogg' });
    const promise = fetch(url, { signal: this.aborter?.signal }).then((response) => {
      if (!response.ok) throw new Error(name + ' HTTP ' + response.status);
      return response.arrayBuffer();
    });
    cache.set(name, promise);
    void promise.catch(() => {
      if (cache.get(name) === promise) cache.delete(name);
    });
    return promise;
  }

  private syncTrack() {
    if (this.nativeAudio && this.wanted) { this.nativeAudio.track(this.wanted); return; }
    const ctx = this.ctx, name = this.wanted;
    if (!ctx || ctx.state !== 'running' || !name || this.current?.name === name || this.loading === name || this.retry !== undefined) return;
    this.loading = name;
    const request = this.request;
    void this.startTrack(ctx, name, request);
  }

  private async startTrack(ctx: AudioContext, name: MusicTrack, request: number) {
    const currentRequest = () => this.ctx === ctx && this.request === request && !this.disposed;
    try {
      const bytes = await this.trackBytes(name);
      if (!currentRequest()) return;
      // decodeAudioData detaches its input. Cache the small encoded OGG and retain PCM only while playing.
      const buffer = await ctx.decodeAudioData(bytes.slice(0));
      if (!currentRequest() || ctx.state !== 'running') return;
      if (buffer.duration <= AUDIO.loops[name]) throw new Error('音乐时长小于循环起点 ' + name);
      const source = ctx.createBufferSource(), gain = ctx.createGain(), at = ctx.currentTime;
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = AUDIO.loops[name];
      source.loopEnd = buffer.duration;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(AUDIO.trackGain, at + AUDIO.fadeIn);
      source.connect(gain);
      gain.connect(this.music!);
      const voice: TrackVoice = { name, source, gain, started: at };
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        this.sources.delete(voice);
      };
      source.start(at);
      this.sources.add(voice);
      const previous = this.current;
      if (previous) {
        const oldGain = previous.gain.gain;
        const level = AUDIO.trackGain * Math.min(1, (at - previous.started) / AUDIO.fadeIn);
        oldGain.cancelScheduledValues(at);
        oldGain.setValueAtTime(level, at);
        oldGain.linearRampToValueAtTime(0, at + AUDIO.fadeOut);
        previous.source.stop(at + AUDIO.fadeOut + AUDIO.stopTail);
      }
      this.current = voice;
      this.lastError = null;
      this.musicLog.push({ from: previous?.name ?? null, to: name, at, loopStart: source.loopStart,
        loopEnd: source.loopEnd, fadeOut: previous ? AUDIO.fadeOut : 0, fadeIn: AUDIO.fadeIn });
      if (this.musicLog.length > 32) this.musicLog.shift();
    } catch (error) {
      if (!currentRequest()) return;
      this.encoded.delete(name);
      this.lastError = String(error);
      console.warn('[森林音频]', this.lastError);
      this.retry = window.setTimeout(() => { this.retry = undefined; this.syncTrack(); }, AUDIO.retrySeconds * 1000);
    } finally {
      if (currentRequest()) this.loading = null;
    }
  }

  private clearRetry() {
    if (this.retry !== undefined) window.clearTimeout(this.retry);
    this.retry = undefined;
  }

  ok(key: string, minGap: number) {
    if (this.nativeAudio) return this.limiter.ok(key, minGap, Date.now() / 1000);
    return this.ctx?.state === 'running' && this.limiter.ok(key, minGap, this.ctx.currentTime);
  }

  play(name: SfxName, options: SfxOptions = {}) {
    if (this.nativeAudio) {
      const voices = scoreSound(name, options, Math.random, (key, gap) => this.ok(key, gap));
      return voices.length > 0 && this.nativeAudio.play(name, options);
    }
    const ctx = this.ctx;
    if (this.disposed || !this.synth || ctx?.state !== 'running') {
      if (!this.disposed && name === 'bossStart') this.pendingIntro = true;
      return false;
    }
    const at = ctx.currentTime;
    const voices = scoreSound(name, options, Math.random, (key, gap) => this.limiter.ok(key, gap, at));
    const count = this.synth.play(voices, at);
    if (!count) return false;
    this.sfxLog.push({ name, at, voices: count, element: options.element });
    if (this.sfxLog.length > 96) this.sfxLog.shift();
    return true;
  }

  hit(effectiveness = 1, critical = false, mega = false) { return this.play('hit', { effectiveness, critical, mega }); }
  shot(element: Element, strength = .5) { return this.play('shot', { element, strength }); }
  beam(element: Element) { return this.play('beam', { element }); }
  cone(element: Element, duration: number) { return this.play('cone', { element, duration }); }
  nova(element: Element) { return this.play('nova', { element }); }
  slash(element: Element) { return this.play('slash', { element }); }
  endIntro() { this.pendingIntro = false; }

  snapshot() {
    const current = this.current;
    return {
      context: this.ctx?.state ?? 'locked', requested: this.wanted, track: current?.name ?? null,
      fieldTrack: this.fieldTrack, loop: current?.source.loop ?? false,
      loopStart: current?.source.loopStart ?? null, loopEnd: current?.source.loopEnd ?? null,
      volumes: { ...this.volumes },
      gains: { master: this.master?.gain.value ?? null, music: this.music?.gain.value ?? null,
        sfx: this.sfx?.gain.value ?? null, track: current?.gain.gain.value ?? null },
      compressor: { threshold: this.compressor?.threshold.value ?? null, ratio: this.compressor?.ratio.value ?? null },
      musicLog: this.musicLog.slice(), sfxLog: this.sfxLog.slice(), lastError: this.lastError,
    };
  }

  private releaseGraph() {
    this.request++;
    this.loading = null;
    this.current = null;
    this.clearRetry();
    for (const voice of this.sources) {
      voice.source.onended = null;
      voice.source.stop();
      voice.source.disconnect();
      voice.gain.disconnect();
    }
    this.sources.clear();
    this.synth?.destroy();
    this.synth = undefined;
    this.limiter = new SfxLimiter();
    this.sfx?.disconnect();
    this.music?.disconnect();
    this.master?.disconnect();
    this.compressor?.disconnect();
    this.sfx = this.music = this.master = undefined;
    this.compressor = undefined;
    const ctx = this.ctx;
    this.ctx = undefined;
    if (ctx) {
      ctx.onstatechange = null;
      if (ctx.state !== 'closed') void ctx.close().catch(() => {});
    }
  }

  onDestroy() {
    this.disposed = true;
    this.endIntro();
    this.wanted = this.fieldTrack = null;
    if (this.nativeAudio) { this.nativeAudio.dispose(); return; }
    for (const event of ['pointerdown', 'keydown', 'touchend']) window.removeEventListener(event, this.unlock, true);
    window.removeEventListener('pageshow', this.wake);
    window.removeEventListener('focus', this.wake);
    document.removeEventListener('visibilitychange', this.wake);
    this.aborter?.abort();
    this.encoded.clear();
    this.releaseGraph();
  }
}
