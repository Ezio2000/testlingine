// 合成音效与环境音乐（WebAudio，不需要任何音频文件）。
import type { Theme } from '../levels/themes';

const SCALES: Record<Theme['music']['mode'], number[]> = {
  major: [0, 2, 4, 7, 9, 12, 14, 16],
  minor: [0, 3, 5, 7, 10, 12, 15, 17],
  dorian: [0, 2, 3, 7, 9, 12, 14, 15],
  lydian: [0, 2, 4, 6, 7, 11, 12, 14],
  phrygian: [0, 1, 3, 7, 8, 12, 13, 15],
};

export class Sound {
  private ctx?: AudioContext;
  private master?: GainNode;
  private sfx?: GainNode;
  private musicBus?: GainNode;
  private verb?: ConvolverNode;
  private noise?: AudioBuffer;
  private beds: { fire?: GainNode; rain?: GainNode; wind?: GainNode } = {};
  private musicNodes: AudioNode[] = [];
  private musicTimer = 0;
  private theme?: Theme;
  private last = new Map<string, number>();
  volume = 0.7;

  start(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const ctx = new AudioContext();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 4;
      comp.connect(ctx.destination);
      this.master = ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(comp);
      this.sfx = ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
      this.musicBus = ctx.createGain(); this.musicBus.gain.value = 0.32; this.musicBus.connect(this.master);
      const len = ctx.sampleRate * 2;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      // 简单混响：指数衰减的噪声脉冲
      this.verb = ctx.createConvolver();
      const ir = ctx.createBuffer(2, ctx.sampleRate * 2.4, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const ch = ir.getChannelData(c);
        for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 3.2);
      }
      this.verb.buffer = ir;
      const wet = ctx.createGain(); wet.gain.value = 0.35;
      this.verb.connect(wet); wet.connect(this.master);
      for (const k of ['fire', 'rain', 'wind'] as const) this.beds[k] = this.bed(k);
      if (this.theme) this.music(this.theme);
    } catch { this.ctx = undefined; }
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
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
    src.connect(f); f.connect(g); g.connect(this.sfx!);
    if (kind === 'fire') {
      // 噼啪声：快速的随机增益调制
      const mod = ctx.createGain(); mod.gain.value = 0.5;
      const lfo = ctx.createBufferSource(); lfo.buffer = this.noise!; lfo.loop = true; lfo.playbackRate.value = 0.02;
      lfo.connect(mod); mod.connect(g.gain); lfo.start();
    }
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
    const t = this.ctx?.currentTime ?? 0;
    this.beds.fire?.gain.setTargetAtTime(Math.min(0.5, fire * 0.5), t, 0.3);
    this.beds.rain?.gain.setTargetAtTime(rain * 0.12, t, 0.5);
    this.beds.wind?.gain.setTargetAtTime(wind * 0.18, t, 0.8);
  }

  private throttle(key: string, gap: number): boolean {
    const now = this.ctx?.currentTime ?? 0;
    if ((this.last.get(key) ?? -9) > now - gap) return false;
    this.last.set(key, now);
    return true;
  }

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private noiseHit(t: number, type: BiquadFilterType, f0: number, f1: number, peak: number, attack: number, decay: number, verb = 0): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise!;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    const g = ctx.createGain();
    this.env(g, t, peak, attack, decay);
    src.connect(f); f.connect(g); g.connect(this.sfx!);
    if (verb) { const s = ctx.createGain(); s.gain.value = verb; g.connect(s); s.connect(this.verb!); }
    src.start(t, Math.random() * 1.5); src.stop(t + attack + decay + 0.1);
  }

  private tone(t: number, type: OscillatorType, f0: number, f1: number, peak: number, attack: number, decay: number, verb = 0.3, bus?: AudioNode): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    const g = ctx.createGain();
    this.env(g, t, peak, attack, decay);
    o.connect(g); g.connect(bus ?? this.sfx!);
    if (verb) { const s = ctx.createGain(); s.gain.value = verb; g.connect(s); s.connect(this.verb!); }
    o.start(t); o.stop(t + attack + decay + 0.1);
  }

  play(name: string, power = 1): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.005;
    switch (name) {
      case 'explosion':
        if (!this.throttle('boom', 0.06)) return;
        this.noiseHit(t, 'lowpass', 2600 * power, 120, 0.9 * Math.min(1.4, power), 0.008, 1.3 * power, 0.5);
        this.tone(t, 'sine', 90, 32, 0.9 * Math.min(1.3, power), 0.01, 0.7 * power, 0.2);
        break;
      case 'zap':
        if (!this.throttle('zap', 0.08)) return;
        for (let i = 0; i < 3; i++) this.tone(t + i * 0.035, 'sawtooth', 700 + Math.random() * 600, 2400 + Math.random() * 900, 0.12, 0.004, 0.06, 0.15);
        this.noiseHit(t, 'highpass', 4000, 8000, 0.25, 0.003, 0.14);
        break;
      case 'thunder':
        this.noiseHit(t, 'lowpass', 900, 60, 0.7, 0.05, 2.6, 0.6);
        this.noiseHit(t + 0.25, 'lowpass', 500, 50, 0.5, 0.2, 2.2, 0.6);
        break;
      case 'ignite':
        if (!this.throttle('ign', 0.12)) return;
        this.noiseHit(t, 'bandpass', 1600, 900, 0.18, 0.01, 0.25);
        break;
      case 'freeze':
        if (!this.throttle('frz', 0.15)) return;
        this.tone(t, 'sine', 2300, 3600, 0.08, 0.02, 0.5, 0.6);
        this.tone(t + 0.04, 'triangle', 3100, 4200, 0.05, 0.02, 0.45, 0.6);
        this.noiseHit(t, 'highpass', 6000, 9000, 0.08, 0.02, 0.35);
        break;
      case 'splash':
        if (!this.throttle('spl', 0.08)) return;
        this.noiseHit(t, 'bandpass', 1400, 300, 0.35, 0.01, 0.45, 0.2);
        break;
      case 'kill': {
        if (!this.throttle('kill', 0.05)) return;
        const base = this.theme ? this.theme.music.root * 2 : 392;
        const scale = SCALES[this.theme?.music.mode ?? 'major'];
        const n = scale[Math.floor(Math.random() * 5)]!;
        this.tone(t, 'triangle', base * Math.pow(2, n / 12), base * Math.pow(2, n / 12) * 0.99, 0.16, 0.005, 0.35, 0.5);
        break;
      }
      case 'heart':
        this.tone(t, 'sine', 120, 60, 0.7, 0.01, 0.6, 0.3);
        this.tone(t, 'sawtooth', 233, 220, 0.12, 0.01, 0.5, 0.4);
        this.tone(t, 'sawtooth', 247, 233, 0.1, 0.01, 0.5, 0.4);
        break;
      case 'wave': {
        const r = this.theme?.music.root ?? 196;
        for (const [k, m] of [[0, 1], [1, 1.5], [2, 2]] as const) this.tone(t + k * 0.02, 'sawtooth', r * m, r * m, 0.09, 0.25, 1.4, 0.6);
        break;
      }
      case 'tool': this.noiseHit(t, 'bandpass', 600, 2400, 0.12, 0.02, 0.18); break;
      case 'place': this.tone(t, 'sine', 180, 90, 0.3, 0.005, 0.18, 0.1); this.noiseHit(t, 'lowpass', 900, 200, 0.2, 0.005, 0.15); break;
      case 'gust': this.noiseHit(t, 'bandpass', 300, 2200, 0.45, 0.12, 0.55, 0.3); break;
      case 'meteor': this.tone(t, 'sine', 1900, 300, 0.12, 0.05, 1.3, 0.4); this.noiseHit(t, 'bandpass', 3000, 500, 0.18, 0.2, 1.1); break;
      case 'crack': if (!this.throttle('crk', 0.1)) return; this.noiseHit(t, 'highpass', 1200, 400, 0.22, 0.003, 0.12); this.tone(t, 'square', 140, 80, 0.06, 0.003, 0.08, 0); break;
      case 'spawn': if (!this.throttle('spn', 0.15)) return; this.tone(t, 'sine', 140, 260, 0.1, 0.25, 0.3, 0.5); break;
      case 'discovery': {
        const r = (this.theme?.music.root ?? 220) * 2;
        [0, 4, 7, 12].forEach((s, i) => this.tone(t + i * 0.09, 'triangle', r * Math.pow(2, s / 12), r * Math.pow(2, s / 12), 0.12, 0.01, 0.7, 0.7));
        break;
      }
      case 'win': {
        const r = this.theme?.music.root ?? 220;
        [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => this.tone(t + i * 0.11, 'triangle', r * Math.pow(2, s / 12), r * Math.pow(2, s / 12), 0.14, 0.01, 1.2, 0.8));
        break;
      }
      case 'lose': {
        const r = this.theme?.music.root ?? 220;
        [12, 10, 7, 3, 0].forEach((s, i) => this.tone(t + i * 0.18, 'sawtooth', r * Math.pow(2, s / 12), r * Math.pow(2, s / 12) * 0.98, 0.08, 0.02, 1.0, 0.8));
        break;
      }
      case 'ui': this.tone(t, 'sine', 880, 1100, 0.05, 0.003, 0.08, 0.1); break;
      // 弩弦、炮口、喷火、弹簧、引力石
      case 'twang': if (!this.throttle('twg', 0.08)) return; this.tone(t, 'triangle', 520, 180, 0.09, 0.002, 0.12, 0.05); this.noiseHit(t, 'highpass', 2600, 900, 0.05, 0.002, 0.06); break;
      case 'boom': if (!this.throttle('bom', 0.12)) return; this.tone(t, 'sine', 120, 45, 0.35, 0.004, 0.35, 0.25); this.noiseHit(t, 'lowpass', 900, 120, 0.3, 0.003, 0.3, 0.2); break;
      case 'whoosh': if (!this.throttle('wsh', 0.25)) return; this.noiseHit(t, 'bandpass', 500, 1600, 0.12, 0.05, 0.3, 0.1); break;
      case 'spring': if (!this.throttle('spr', 0.1)) return; this.tone(t, 'sine', 220, 880, 0.16, 0.004, 0.22, 0.15); break;
      case 'hum': if (!this.throttle('hum', 0.3)) return; this.tone(t, 'sine', 70, 140, 0.18, 0.12, 0.5, 0.4); this.tone(t, 'sine', 210, 105, 0.06, 0.08, 0.5, 0.4); break;
    }
  }

  /** 每个世界的环境音乐：持续的和声铺底 + 稀疏的音盒旋律 */
  music(theme: Theme): void {
    this.theme = theme;
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    for (const n of this.musicNodes) { try { (n as OscillatorNode).stop?.(); } catch { /* 已停止 */ } n.disconnect(); }
    this.musicNodes = [];
    const t = ctx.currentTime;
    const root = theme.music.root / 2;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = theme.night ? 520 : 760; f.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 4);
    f.connect(g); g.connect(this.musicBus);
    const sv = ctx.createGain(); sv.gain.value = 0.6; g.connect(sv); sv.connect(this.verb!);
    const scale = SCALES[theme.music.mode];
    for (const [i, semis] of [0, scale[2]!, 7, 12].entries()) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator(); o.type = i === 3 ? 'triangle' : 'sawtooth';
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
  }

  /** 每帧调用：按节奏播放音盒音符 */
  tick(dt: number): void {
    const ctx = this.ctx, theme = this.theme;
    if (!ctx || !theme || ctx.state !== 'running' || !this.musicBus) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = (1.6 + Math.random() * 1.8) / theme.music.pace;
    const scale = SCALES[theme.music.mode];
    const t = ctx.currentTime + 0.01;
    const base = theme.music.root * 2;
    const n = scale[Math.floor(Math.random() * scale.length)]!;
    const fr = base * Math.pow(2, n / 12);
    this.tone(t, 'sine', fr, fr, 0.05, 0.01, 1.6, 0.9, this.musicBus);
    if (Math.random() < 0.35) this.tone(t + 0.18, 'triangle', fr * 1.5, fr * 1.5, 0.025, 0.01, 1.2, 0.9, this.musicBus);
  }
}
