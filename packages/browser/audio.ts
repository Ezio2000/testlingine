// Web Audio 合成器。由用户交互触发 start，音乐可以在启动前设置。
export interface Music {
  root: number;
  scale: readonly number[];
  pace: number;
  cutoff: number;
}

export class AmbientSynth {
  protected ctx?: AudioContext;
  private master?: GainNode;
  private sfx?: GainNode;
  private musicBus?: GainNode;
  private verb?: ConvolverNode;
  private noise?: AudioBuffer;
  private beds: { fire?: GainNode; rain?: GainNode; wind?: GainNode } = {};
  private musicNodes: AudioNode[] = [];
  private musicTimer = 0;
  protected track?: Music;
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
      if (this.track) this.setMusic(this.track);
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

  protected throttle(key: string, gap: number): boolean {
    const now = this.ctx?.currentTime ?? 0;
    if ((this.last.get(key) ?? -9) > now - gap) return false;
    this.last.set(key, now);
    return true;
  }

  private envelope(source: AudioNode, t: number, peak: number, attack: number, decay: number, verb: number, bus: AudioNode = this.sfx!): void {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    source.connect(g); g.connect(bus);
    if (verb) {
      const send = this.ctx!.createGain();
      send.gain.value = verb;
      g.connect(send); send.connect(this.verb!);
    }
  }

  protected noiseHit(t: number, type: BiquadFilterType, f0: number, f1: number, peak: number, attack: number, decay: number, verb = 0): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise!;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    src.connect(f);
    this.envelope(f, t, peak, attack, decay, verb);
    src.start(t, Math.random() * 1.5); src.stop(t + attack + decay + 0.1);
  }

  protected tone(t: number, type: OscillatorType, f0: number, f1: number, peak: number, attack: number, decay: number, verb = 0.3, bus?: AudioNode): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    this.envelope(o, t, peak, attack, decay, verb, bus);
    o.start(t); o.stop(t + attack + decay + 0.1);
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
    const ctx = this.ctx, track = this.track;
    if (!ctx || !track || ctx.state !== 'running' || !this.musicBus) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = (1.6 + Math.random() * 1.8) / track.pace;
    const scale = track.scale;
    const t = ctx.currentTime + 0.01;
    const base = track.root * 2;
    const n = scale[Math.floor(Math.random() * scale.length)]!;
    const fr = base * Math.pow(2, n / 12);
    this.tone(t, 'sine', fr, fr, 0.05, 0.01, 1.6, 0.9, this.musicBus);
    if (Math.random() < 0.35) this.tone(t + 0.18, 'triangle', fr * 1.5, fr * 1.5, 0.025, 0.01, 1.2, 0.9, this.musicBus);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = this.master = this.musicBus = this.sfx = this.verb = this.noise = undefined;
    this.beds = {};
    this.musicNodes = [];
    this.last.clear();
  }
}
