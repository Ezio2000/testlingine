/** 一个音效由音频时钟上相对起点不同的振荡器和滤波噪声组成。 */
export interface AudioCue {
  gap?: number;
  layers: (({ tone: OscillatorType } | { noise: BiquadFilterType }) & {
    from: number; to: number; peak: number; attack: number; decay: number; reverb?: number; delay?: number;
  })[];
}

// 在用户交互中调用 start。tone 和 noiseHit 使用音频时钟上的绝对秒数。
export class AudioSynth {
  protected ctx?: AudioContext;
  private master?: GainNode;
  protected sfx?: GainNode;
  protected musicBus?: GainNode;
  protected verb?: ConvolverNode;
  protected noise?: AudioBuffer;
  private last = new Map<string, number>();
  volume = 0.7;
  get currentTime(): number { return this.ctx?.currentTime ?? 0; }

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
      this.onStart();
    } catch {
      this.dispose();
    }
  }

  protected onStart(): void {}

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  protected throttle(key: string, gap: number): boolean {
    const now = this.currentTime;
    if ((this.last.get(key) ?? -9) > now - gap) return false;
    this.last.set(key, now);
    return true;
  }

  playCue(key: string, cue: AudioCue, start = this.currentTime): void {
    if (!this.ctx || (cue.gap && !this.throttle(key, cue.gap))) return;
    for (const layer of cue.layers) {
      const { from, to, peak, attack, decay, reverb, delay = 0 } = layer;
      if ('tone' in layer) this.tone(start + delay, layer.tone, from, to, peak, attack, decay, reverb);
      else this.noiseHit(start + delay, layer.noise, from, to, peak, attack, decay, reverb);
    }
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

  noiseHit(t: number, type: BiquadFilterType, f0: number, f1: number, peak: number, attack: number, decay: number, verb = 0): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource(); src.buffer = this.noise!;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    src.connect(f);
    this.envelope(f, t, peak, attack, decay, verb);
    src.start(t, Math.random() * 1.5); src.stop(t + attack + decay + 0.1);
  }

  tone(t: number, type: OscillatorType, f0: number, f1: number, peak: number, attack: number, decay: number, verb = 0.3, bus?: AudioNode): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay);
    this.envelope(o, t, peak, attack, decay, verb, bus);
    o.start(t); o.stop(t + attack + decay + 0.1);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = this.master = this.musicBus = this.sfx = this.verb = this.noise = undefined;
    this.last.clear();
  }
}
