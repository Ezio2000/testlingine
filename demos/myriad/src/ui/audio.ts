// 合成音效与环境音乐（WebAudio，不需要任何音频文件）。
import { AmbientSynth } from '@ningine/browser/audio';
import type { Theme } from '../levels/themes';

const SCALES: Record<Theme['music']['mode'], number[]> = {
  major: [0, 2, 4, 7, 9, 12, 14, 16],
  minor: [0, 3, 5, 7, 10, 12, 15, 17],
  dorian: [0, 2, 3, 7, 9, 12, 14, 15],
  lydian: [0, 2, 4, 6, 7, 11, 12, 14],
  phrygian: [0, 1, 3, 7, 8, 12, 13, 15],
};

export class Sound extends AmbientSynth {
  music({ music, night }: Theme): void {
    this.setMusic({ root: music.root, pace: music.pace, scale: SCALES[music.mode], cutoff: night ? 520 : 760 });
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
        const base = (this.track?.root ?? 196) * 2;
        const scale = this.track?.scale ?? SCALES.major;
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
        const r = this.track?.root ?? 196;
        for (const [k, m] of [[0, 1], [1, 1.5], [2, 2]] as const) this.tone(t + k * 0.02, 'sawtooth', r * m, r * m, 0.09, 0.25, 1.4, 0.6);
        break;
      }
      case 'tool': this.noiseHit(t, 'bandpass', 600, 2400, 0.12, 0.02, 0.18); break;
      case 'place': this.tone(t, 'sine', 180, 90, 0.3, 0.005, 0.18, 0.1); this.noiseHit(t, 'lowpass', 900, 200, 0.2, 0.005, 0.15); break;
      case 'gust': this.noiseHit(t, 'bandpass', 300, 2200, 0.45, 0.12, 0.55, 0.3); break;
      case 'meteor': this.tone(t, 'sine', 1900, 300, 0.12, 0.05, 1.3, 0.4); this.noiseHit(t, 'bandpass', 3000, 500, 0.18, 0.2, 1.1); break;
      case 'crack': if (!this.throttle('crk', 0.1)) return; this.noiseHit(t, 'highpass', 1200, 400, 0.22, 0.003, 0.12); this.tone(t, 'square', 140, 80, 0.06, 0.003, 0.08, 0); break;
      case 'spawn': if (!this.throttle('spn', 0.15)) return; this.tone(t, 'sine', 140, 260, 0.1, 0.25, 0.3, 0.5); break;
      case 'discovery':
      case 'win':
      case 'lose': {
        const notes = {
          discovery: { intervals: [0, 4, 7, 12], gap: 0.09, peak: 0.12, decay: 0.7, verb: 0.7 },
          win: { intervals: [0, 4, 7, 12, 16, 19, 24], gap: 0.11, peak: 0.14, decay: 1.2, verb: 0.8 },
          lose: { intervals: [12, 10, 7, 3, 0], gap: 0.18, peak: 0.08, decay: 1, verb: 0.8 },
        }[name];
        const root = (this.track?.root ?? 220) * (name === 'discovery' ? 2 : 1);
        const lost = name === 'lose';
        notes.intervals.forEach((n, i) => {
          const f = root * Math.pow(2, n / 12);
          this.tone(t + i * notes.gap, lost ? 'sawtooth' : 'triangle', f, lost ? f * 0.98 : f,
            notes.peak, lost ? 0.02 : 0.01, notes.decay, notes.verb);
        });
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
}
