import { AudioSynth, type AudioCue } from '@ningine/browser/audio';

export interface Music {
  root: number;
  scale: readonly number[];
  pace: number;
  cutoff: number;
}

export type MusicalCue = AudioCue | {
  tone: OscillatorType; gap?: number; root: number; multiplier?: number;
  spacing?: number; peak: number; attack: number; decay: number; reverb: number; bend?: number;
} & ({ intervals: number[] } | { ratios: number[] } | { sample: number });

// 音阶级数，负值为休止。
const melody = [0, 2, 4, -1, 5, 4, 2, -1, 1, 2, 4, 6, 5, 2, 0, -1];

export class AmbientSynth extends AudioSynth {
  private beds: { fire?: GainNode; rain?: GainNode; wind?: GainNode } = {};
  private musicNodes: AudioNode[] = [];
  private musicTimer = 0;
  private beat = 0;
  protected track?: Music;

  protected override onStart(): void {
    for (const k of ['fire', 'rain', 'wind'] as const) this.beds[k] = this.bed(k);
    if (this.track) this.setMusic(this.track);
  }

  private bed(kind: 'fire' | 'rain' | 'wind'): GainNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise!; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = kind === 'rain' ? 'highpass' : kind === 'fire' ? 'bandpass' : 'lowpass';
    f.frequency.value = kind === 'rain' ? 2500 : kind === 'fire' ? 900 : 380;
    f.Q.value = kind === 'fire' ? 0.6 : 0.4;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f); g.connect(this.sfx!);
    if (kind === 'fire') {
      // 噼啪声：快速的随机增益调制
      const mod = ctx.createGain(); mod.gain.value = 0.5;
      const lfo = ctx.createBufferSource(); lfo.buffer = this.noise!; lfo.loop = true; lfo.playbackRate.value = 0.02;
      // 调制独立于火势音量，火势为零时噪声也必须归零。
      const crackle = ctx.createGain();
      lfo.connect(mod); mod.connect(crackle.gain); lfo.start();
      f.connect(crackle); crackle.connect(g);
    } else f.connect(g);
    if (kind === 'wind') {
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
      const amt = ctx.createGain(); amt.gain.value = 180;
      lfo.connect(amt); amt.connect(f.frequency); lfo.start();
    }
    src.start();
    return g;
  }

  /** 持续环境：火势、雨、风（0..1） */
  ambience(fire: number, rain: number, wind: number): void {
    const t = this.currentTime;
    this.beds.fire?.gain.setTargetAtTime(Math.min(0.14, fire * 0.14), t, 0.3);
    this.beds.rain?.gain.setTargetAtTime(rain * 0.12, t, 0.5);
    this.beds.wind?.gain.setTargetAtTime(wind * 0.18, t, 0.8);
  }

  /** 环境音乐使用持续的和声铺底 + 稀疏的音盒旋律 */
  setMusic(track: Music): void {
    if (track.scale.length < 3 || !(track.root > 0 && track.pace > 0)) throw new RangeError('无效的环境音乐参数');
    this.track = track;
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    for (const n of this.musicNodes) { try { (n as OscillatorNode).stop?.(); } catch { /* 已停止 */ } n.disconnect(); }
    this.musicNodes = [];
    const t = ctx.currentTime;
    const root = track.root / 2;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = track.cutoff; f.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 4);
    f.connect(g); g.connect(this.musicBus);
    const sv = ctx.createGain(); sv.gain.value = 0.6; g.connect(sv); sv.connect(this.verb!);
    const scale = track.scale;
    for (const [i, semis] of [0, scale[2]!, 7, 12].entries()) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator(); o.type = i === 3 ? 'triangle' : 'sine';
        o.frequency.value = root * Math.pow(2, semis / 12); o.detune.value = det;
        const og = ctx.createGain(); og.gain.value = i === 3 ? 0.05 : 0.035;
        o.connect(og); og.connect(f); o.start();
        this.musicNodes.push(o, og);
      }
    }
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const la = ctx.createGain(); la.gain.value = 260;
    lfo.connect(la); la.connect(f.frequency); lfo.start();
    this.musicNodes.push(lfo, la, f, g, sv);
    this.musicTimer = 0;
    this.beat = 0;
  }

  /** 每帧调用：按节奏播放音盒音符 */
  tick(dt: number): void {
    const ctx = this.ctx, track = this.track;
    if (!ctx || !track || ctx.state !== 'running' || !this.musicBus) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    const step = melody[this.beat++ % melody.length]!;
    this.musicTimer += (step < 0 ? 0.9 : 0.6) / track.pace;
    if (step < 0) return;
    const scale = track.scale;
    const t = ctx.currentTime + 0.01;
    const base = track.root * 2;
    const n = scale[step % scale.length]!;
    const fr = base * Math.pow(2, n / 12);
    this.tone(t, 'sine', fr, fr, 0.085, 0.035, 2.2, 0.45, this.musicBus);
    if (Math.random() < 0.35) this.tone(t + 0.18, 'triangle', fr * 1.5, fr * 1.5, 0.025, 0.01, 1.2, 0.9, this.musicBus);
  }

  /** 旋律跟随当前调式。也可传固定频率的分层音效。 */
  cue(key: string, cue: MusicalCue, t = this.currentTime): void {
    if ('layers' in cue) return this.playCue(key, cue, t);
    if (!this.ctx || (cue.gap && !this.throttle(key, cue.gap))) return;
    const root = (this.track?.root ?? cue.root) * (cue.multiplier ?? 1);
    const scale = this.track?.scale ?? [0, 2, 4, 7, 9];
    const intervals = 'sample' in cue ? [scale[Math.floor(Math.random() * Math.min(scale.length, cue.sample))]!]
      : 'intervals' in cue ? cue.intervals : undefined;
    const ratios = 'ratios' in cue ? cue.ratios : intervals!.map(n => Math.pow(2, n / 12));
    ratios.forEach((ratio, i) => {
      const frequency = root * ratio;
      this.tone(t + i * (cue.spacing ?? 0), cue.tone, frequency, frequency * (cue.bend ?? 1),
        cue.peak, cue.attack, cue.decay, cue.reverb);
    });
  }

  override dispose(): void {
    super.dispose();
    this.beds = {};
    this.musicNodes = [];
  }
}
