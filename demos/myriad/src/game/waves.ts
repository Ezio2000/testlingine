import type { EnemyKind } from '../catalog';
import type { Session } from './session';
import { PHYSICS_DT, TickQueue, ticks } from '@ningine/game';
import type { BuiltLevel, WaveGroup } from '../levels/types';
import { gait, KINDS } from './kinds';

interface Pending { kind: EnemyKind; rift: number }

// 预览按基础队列统计，实战按 swarm 调节数量和间隔。显式指定裂隙的敌人不参与轮转。
export function* spawns(rifts: BuiltLevel['rifts'], wave: WaveGroup[], swarm = 1) {
  const all = rifts.map((_, i) => i);
  const ground = all.filter(i => !rifts[i]!.air);
  const air = all.filter(i => rifts[i]!.air);
  let cursor = 0;
  for (const g of wave) {
    const matching = gait(KINDS[g.kind]) === 'fly' ? air : ground;
    const pool = matching.length ? matching : all;
    const count = Math.max(1, Math.round(g.count * swarm)), every = g.every / Math.sqrt(swarm);
    for (let k = 0; k < count; k++) {
      const rift = g.rift ?? pool[cursor++ % pool.length]!;
      yield { kind: g.kind, rift, delay: ticks((g.delay ?? 0) + k * every) };
    }
  }
}

export class Waves {
  constructor(private readonly session: Session) {}

  private readonly pending = new TickQueue<Pending>();
  get empty() { return this.pending.empty; }

  update(tick: number, t: number): void {
    if (this.session.betweenWaves && t >= this.session.nextWaveAt) this.startWave();
    for (let p = this.pending.take(tick); p; p = this.pending.take(tick)) this.spawnFoe(p);
  }

  private startWave(): void {
    this.session.waveIndex++;
    const { spec, rifts } = this.session.level;
    const wave = spec.waves[this.session.waveIndex]!;
    const now = this.session.tick;
    for (const foe of spawns(rifts, wave, spec.swarm)) this.pending.schedule(now + foe.delay, foe);
    const last = this.pending.lastTick ?? now;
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
