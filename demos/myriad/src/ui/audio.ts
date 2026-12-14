// 合成音效与环境音乐（WebAudio，不需要任何音频文件）。
import { AmbientSynth } from '@ningine/presets/audio';
import type { AudioCue } from '@ningine/browser/audio';
import sounds from '../content/sounds.json';
import type { Theme } from '../render/themes';

export type Cues = Record<string, AudioCue>;
const cues = sounds as Record<keyof typeof sounds, AudioCue>;
export type SoundName = keyof typeof cues | 'explosion' | 'zap' | 'kill' | 'wave' | 'discovery' | 'win' | 'lose';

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

  play(name: SoundName, power = 1): void {
    if (this.ctx?.state !== 'running') return;
    const t = this.currentTime + 0.005;
    switch (name) {
      case 'explosion':
        if (!this.throttle(name, 0.06)) return;
        this.noiseHit(t, 'lowpass', 2600 * power, 120, 0.9 * Math.min(1.4, power), 0.008, 1.3 * power, 0.5);
        this.tone(t, 'sine', 90, 32, 0.9 * Math.min(1.3, power), 0.01, 0.7 * power, 0.2);
        break;
      case 'zap':
        if (!this.throttle('zap', 0.08)) return;
        for (let i = 0; i < 3; i++) this.tone(t + i * 0.035, 'sawtooth', 700 + Math.random() * 600, 2400 + Math.random() * 900, 0.12, 0.004, 0.06, 0.15);
        this.noiseHit(t, 'highpass', 4000, 8000, 0.25, 0.003, 0.14);
        break;
      case 'kill': {
        if (!this.throttle('kill', 0.05)) return;
        const base = (this.track?.root ?? 196) * 2;
        const scale = this.track?.scale ?? SCALES.major;
        const pitch = base * Math.pow(2, scale[Math.floor(Math.random() * 5)]! / 12);
        this.tone(t, 'triangle', pitch, pitch * 0.99, 0.16, 0.005, 0.35, 0.5);
        break;
      }
      case 'wave': {
        const r = this.track?.root ?? 196;
        for (const [k, m] of [[0, 1], [1, 1.5], [2, 2]] as const) this.tone(t + k * 0.02, 'sawtooth', r * m, r * m, 0.09, 0.25, 1.4, 0.6);
        break;
      }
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
      default: this.playCue(name, cues[name], t);
    }
  }
}
