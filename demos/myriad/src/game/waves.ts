import type { Session } from './session';
import { PHYSICS_DT, PHYSICS_HZ } from '@ningine/core';
import type { EnemyKind } from '../levels/types';
import { KINDS } from './kinds';

interface Pending { at: number; kind: EnemyKind; rift: number }

export class Waves {
  constructor(private readonly session: Session) {}

  private pending: Pending[] = [];
  get empty() { return this.pending.length === 0; }

  update(tick: number, t: number): void {
    if (this.session.betweenWaves && t >= this.session.nextWaveAt) this.startWave();
    while (this.pending.length && this.pending[0]!.at <= tick) this.spawnFoe(this.pending.shift()!);
  }

  startWave(): void {
    if (this.session.waveIndex >= this.session.waves - 1) return;
    this.session.waveIndex++;
    const { spec, rifts } = this.session.level;
    const wave = spec.waves[this.session.waveIndex]!;
    const indices = rifts.map((_, i) => i);
    const now = this.session.tick;
    let cursor = 0;
    const swarm = spec.swarm ?? 1;
    for (const g of wave.groups) {
      const air = KINDS[g.kind].gait === 'fly';
      const matching = indices.filter(i => rifts[i]!.air === air);
      const pool = matching.length ? matching : indices;
      const count = Math.max(1, Math.round(g.count * swarm)), every = g.every / Math.sqrt(swarm);
      for (let k = 0; k < count; k++) {
        const rift = g.rift ?? pool[cursor++ % pool.length]!;
        this.pending.push({ at: now + Math.round(((g.delay ?? 0) + k * every) * PHYSICS_HZ), kind: g.kind, rift });
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    const last = this.pending.at(-1)?.at ?? now;
    this.session.nextWaveAt = last * PHYSICS_DT + spec.pause;
    this.session.emit({ type: 'wave', index: this.session.waveIndex, total: this.session.waves });
  }

  private spawnFoe(p: Pending): void {
    const rift = this.session.level.rifts[p.rift] ?? this.session.level.rifts[0]!;
    const scale = this.session.level.spec.hpScale;
    const jx = this.session.rng.range(-0.5, 0.5), jz = this.session.rng.range(-0.5, 0.5);
    const y = rift.air ? rift.y : rift.y + this.session.foeRadius(p.kind) + 0.2;
    this.session.spawnEnemy(p.kind, [rift.x + jx, y, rift.z + jz], { hpScale: scale });
  }
}
