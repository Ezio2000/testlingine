// 合成音效与环境音乐（WebAudio，不需要任何音频文件）。
import { AmbientSynth, type MusicalCue } from '@ningine/presets/audio';
import sounds from '../content/sounds.json';
import type { Theme } from '../render/themes';

export type Cues = Record<string, MusicalCue>;
const cues = sounds as Record<keyof typeof sounds, MusicalCue>;
export type SoundName = keyof typeof cues | 'explosion' | 'zap';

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
      default: this.cue(name, cues[name], t);
    }
  }
}
