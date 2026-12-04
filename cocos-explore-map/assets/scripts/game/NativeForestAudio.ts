import { AudioClip, AudioSource, Node, resources } from 'cc';
import { AUDIO } from '../core/Constants';
import type { SfxName, SfxOptions } from '../core/Sfx';
import type { AudioVolumes, MusicTrack } from './AudioBus';

// JSB has no WebAudio graph. Use the original music clips and the same scores
// rendered by tools/vfx-bake/bake_sfx.mjs for one-shot effects on Android.
export class NativeForestAudio {
  private readonly music: AudioSource;
  private readonly effects: AudioSource;
  private clips = new Map<string, Promise<AudioClip>>();
  private wanted?: MusicTrack;
  private active = true;
  private gain = 0;

  constructor(node: Node) {
    this.music = node.addComponent(AudioSource);
    const effects = new Node('ForestSounds');
    node.addChild(effects);
    this.effects = effects.addComponent(AudioSource);
  }

  volumes(v: AudioVolumes) {
    this.music.volume = v.master * v.music * AUDIO.busGain.music * AUDIO.trackGain;
    this.gain = v.master * v.sfx * AUDIO.busGain.sfx;
  }

  private load(path: string) {
    let pending = this.clips.get(path);
    if (!pending) {
      pending = new Promise<AudioClip>((resolve, reject) =>
        resources.load(path, AudioClip, (e, clip) => e ? reject(e) : resolve(clip)));
      this.clips.set(path, pending);
      void pending.catch(() => this.clips.delete(path));
    }
    return pending;
  }

  track(name: MusicTrack) {
    if (name === this.wanted) return;
    this.wanted = name;
    void this.load('audio/music/' + name).then(clip => {
      if (!this.active || this.wanted !== name) return;
      this.music.stop();
      this.music.clip = clip;
      this.music.loop = true;
      this.music.play();
    }).catch(() => {
      if (this.wanted === name) this.wanted = undefined;
      console.warn('未能加载森林音乐', name);
    });
  }

  play(name: SfxName, options: SfxOptions) {
    if (!this.active || !this.gain) return false;
    let clip: string = name;
    if (name === 'shot' && options.element === '水') clip = 'shot-water';
    else if (name === 'shot' && options.element === '雷') clip = 'shot-electric';
    else if (name === 'nova' && options.element === '土') clip = 'nova-ground';
    else if (name === 'shiny' && options.extended) clip = 'shiny-extended';
    else if (name === 'hit') {
      if (options.mega) clip = 'hit-mega';
      else if (options.critical) clip = 'hit-critical';
      else if ((options.effectiveness ?? 1) > 1) clip = 'hit-effective';
      else if ((options.effectiveness ?? 1) < 1) clip = 'hit-resisted';
    }
    void this.load('audio/forest-sfx/' + clip).then(audio => {
      if (this.active && this.gain) this.effects.playOneShot(audio, this.gain);
    }).catch(() => console.warn('未能加载森林音效', name));
    return true;
  }

  dispose() {
    this.active = false;
    this.clips.clear();
  }
}
