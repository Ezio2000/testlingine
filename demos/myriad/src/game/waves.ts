import type { EnemyKind } from '../catalog';
import type { Session } from './session';
import { PHYSICS_DT, TickQueue, ticks } from '@ningine/game';
import type { BuiltLevel, WaveGroup } from '../levels/types';
import { gait, KINDS } from './kinds';

// 预览按基础队列统计，实战按 swarm 调节数量和间隔。显式指定裂隙的敌人不参与轮转。
export function* spawns(rifts: BuiltLevel['rifts'], wave: WaveGroup[], swarm = 1) {
  const all = rifts.map((_, i) => i);
  const ground = all.filter(i => !rifts[i]!.air);
  const air = all.filter(i => rifts[i]!.air);
  let cursor = 0;
  for (const g of wave) {
    if (g.rift !== undefined && (!Number.isInteger(g.rift) || !rifts[g.rift])) {
      throw new Error(`${g.kind} 的裂隙下标无效：${g.rift}`);
    }
    const matching = gait(KINDS[g.kind]) === 'fly' ? air : ground;
    const pool = matching.length ? matching : all;
    const count = Math.max(1, Math.round(g.count * swarm)), every = g.every / Math.sqrt(swarm);
    for (let k = 0; k < count; k++) {
      const rift = g.rift ?? pool[cursor++ % pool.length]!;
      yield { kind: g.kind, rift, delay: ticks((g.delay ?? 0) + k * every) };
    }
  }
}

export function mountWaves(s: Session) {
  const pending = new TickQueue<{ kind: EnemyKind; rift: number }>();
  const { rifts, spec } = s.level;
  s.driver.use({ before(tick) {
    if (!s.active) return;
    if (s.betweenWaves && s.time >= s.nextWaveAt) {
      const index = ++s.waveIndex;
      for (const foe of spawns(rifts, spec.waves[index]!, spec.swarm)) pending.schedule(tick + foe.delay, foe);
      s.nextWaveAt = (pending.lastTick ?? tick) * PHYSICS_DT + spec.pause;
      s.emit({ type: 'wave', index, total: s.waves });
    }
    for (let p = pending.take(tick); p; p = pending.take(tick)) {
      const rift = rifts[p.rift]!;
      const y = rift.air ? rift.y : rift.y + s.foeRadius(p.kind) + 0.2;
      s.spawnEnemy(p.kind, [rift.x + s.rng.range(-0.5, 0.5), y, rift.z + s.rng.range(-0.5, 0.5)], { hpScale: spec.hpScale });
    }
  } });
  return pending;
}
