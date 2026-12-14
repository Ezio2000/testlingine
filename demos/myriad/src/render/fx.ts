import { ParticleKind as P, ParticleEffects } from '@ningine/presets/effects';
import type { Placement } from '../contracts';
import bursts from '../content/bursts.json';
import debris from '../content/debris.json';
export { P };

type Position = Pick<Placement, 'x' | 'y' | 'z'>;
export type Burst = keyof typeof bursts;
export interface Emission {
  kind: keyof typeof P;
  lift?: number;
  count: number; speed: number; life: number; size: number;
  start: string; end: string; additive: boolean;
  options?: Parameters<ParticleEffects['burst']>[11];
}
const groups = bursts as Record<Burst, Emission[]>;
const fragments = debris as Record<string, Burst>;

export class Fx extends ParticleEffects {
  scatter(name: Burst, { x, y, z }: Position): void {
    for (const b of groups[name]) {
      this.burst(P[b.kind], x, y + (b.lift ?? 0), z, b.count, b.speed, b.life, b.size,
        parseInt(b.start.slice(1), 16), parseInt(b.end.slice(1), 16), b.additive, b.options);
    }
  }

  place(p: Placement): void {
    this.scatter('place', p);
    if (p.tool === 'frost' || p.tool === 'tesla' || p.tool === 'meteor') this.scatter(p.tool, p);
  }

  debris(e: Position & { material: string; burned: boolean }): void {
    const type = fragments[e.material];
    if (!type) return;
    this.scatter(e.burned && type === 'wood' ? 'char' : e.burned && type === 'leaves' ? 'ash' : type, e);
    if (type === 'water') this.ring(e.x, e.y - 0.2, e.z, 2.3, 0.6, 0x9adcff);
  }

  fire(x: number, y: number, z: number, scale: number, dt: number, spread = 0.4): void {
    const rate = 13 * scale;
    let k = rate * dt;
    while (k > 0) {
      if (Math.random() < k) {
        const ox = (Math.random() - 0.5) * spread, oz = (Math.random() - 0.5) * spread;
        const s = (0.3 + Math.random() * 0.38) * Math.sqrt(scale);
        this.spawn(P.Flame, x + ox, y, z + oz, ox * 0.4, 1.3 + Math.random() * 1.3, oz * 0.4, 0.42 + Math.random() * 0.3, s, s * 0.35,
          0xffc860, 0xd02808, 0.85, true, { drag: 1.2, stretch: 0.35 });
        if (Math.random() < 0.25) this.spawn(P.Glow, x + ox, y + 0.2, z + oz, (Math.random() - 0.5) * 0.8, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 0.8,
          0.9 + Math.random() * 0.9, 0.05, 0.02, 0xffa040, 0xff4010, 1, true, { drag: 0.3, grav: -0.2 });
        if (Math.random() < 0.12) this.spawn(P.Smoke, x + ox, y + 0.5, z + oz, ox * 0.3, 0.7 + Math.random() * 0.5, oz * 0.3, 2.2 + Math.random(), 0.3 * Math.sqrt(scale), 1.1 * Math.sqrt(scale),
          0x2a2624, 0x5a5654, 0.22, false, { drag: 0.6 });
      }
      k -= 1;
    }
  }

  explosion(x: number, y: number, z: number, radius: number, big: boolean): void {
    const n = big ? 110 : 64;
    // 火球：从中心翻滚膨胀的一团火
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.3, sp = (1.5 + Math.random() * 4.5) * (big ? 1.5 : 1);
      const dx = Math.cos(a) * Math.cos(e), dy = Math.sin(e) + 0.45, dz = Math.sin(a) * Math.cos(e);
      const s = radius * (0.3 + Math.random() * 0.35);
      this.spawn(P.Flame, x + dx * 0.3, y + 0.3, z + dz * 0.3, dx * sp, dy * sp + 1, dz * sp, 0.55 + Math.random() * 0.55, s, s * 0.45,
        0xfff2b0, 0xe8300a, 1, true, { drag: 2.6, grav: -1.5, stretch: 0.1 });
    }
    // 翻滚上升的黑烟柱
    for (let i = 0; i < n * 0.7; i++) {
      const a = Math.random() * 6.28, sp = 0.6 + Math.random() * 2.4;
      const s = radius * (0.25 + Math.random() * 0.25);
      this.spawn(P.Smoke, x + Math.cos(a) * 0.5, y + 0.4 + Math.random() * 0.6, z + Math.sin(a) * 0.5, Math.cos(a) * sp, 1.6 + Math.random() * 2.8, Math.sin(a) * sp,
        3 + Math.random() * 2.5, s, s * 3.2, 0x1e1a18, 0x585250, 0.62, false, { drag: 1.1 });
    }
    // 火星与余烬
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.4, sp = 6 + Math.random() * 12;
      this.spawn(P.Spark, x, y + 0.3, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 3, Math.sin(a) * Math.cos(e) * sp,
        0.5 + Math.random() * 0.8, 0.06, 0.02, 0xffe8a0, 0xff6010, 1, true, { grav: 9, drag: 0.5, stretch: 0.09 });
    }
    for (let i = 0; i < n * 0.4; i++) {
      this.spawn(P.Glow, x + (Math.random() - 0.5) * radius, y + 0.5, z + (Math.random() - 0.5) * radius, (Math.random() - 0.5) * 2, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 2,
        2 + Math.random() * 2, 0.07, 0.03, 0xffa040, 0xff3010, 1, true, { drag: 0.3, grav: -0.3 });
    }
    for (let i = 0; i < n * 0.5; i++) {
      const a = Math.random() * 6.28, sp = 3 + Math.random() * 7;
      this.spawn(P.Chip, x, y + 0.3, z, Math.cos(a) * sp, 4 + Math.random() * 7, Math.sin(a) * sp, 1.2 + Math.random(), 0.13, 0.1,
        0x2a2018, 0x1a1410, 1, false, { grav: 14, drag: 0.4, spin: 10 });
    }
    this.spawn(P.Glow, x, y + 0.6, z, 0, 0.5, 0, 0.45, radius * 1.6, radius * 2.8, 0xfff0b0, 0xff6020, 1, true);
    this.ring(x, y + 0.05, z, radius * 1.7, 0.7, 0xffc070);
    this.flash(x, y + 1.2, z, big ? 0xffa040 : 0xff9a40, big ? 90 : 45, radius * 5, big ? 1.0 : 0.6);
  }
}
