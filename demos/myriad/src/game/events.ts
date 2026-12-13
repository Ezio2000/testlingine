import type { Session } from './session';
import { matches, PHYSICS_HZ, TRANSFORM_STRIDE } from '@ningine/core';
import type { EnemyKind, ToolId } from '../levels/types';

export type GameEvent =
  | { type: 'explosion'; x: number; y: number; z: number; radius: number; big: boolean }
  | { type: 'kill'; x: number; y: number; z: number; kind: EnemyKind; reward: number }
  | { type: 'devoured'; x: number; y: number; z: number; kind: EnemyKind }
  | { type: 'heartHit'; damage: number; hp: number }
  | { type: 'removed'; point: number; material: string; x: number; y: number; z: number; burned: boolean }
  | { type: 'split'; x: number; y: number; z: number }
  | { type: 'splash'; x: number; y: number; z: number; lava: boolean }
  | { type: 'spawn'; kind: EnemyKind; x: number; y: number; z: number }
  | { type: 'fuse'; x: number; y: number; z: number }
  | { type: 'roll'; x: number; y: number; z: number }
  | { type: 'beacon'; x: number; y: number; z: number; tx: number; ty: number; tz: number }
  | { type: 'arc'; x: number; y: number; z: number; targets: [number, number, number][] }
  | { type: 'ignite'; x: number; y: number; z: number }
  | { type: 'freeze'; x: number; y: number; z: number }
  | { type: 'gust'; x: number; y: number; z: number; radius: number; dx: number; dz: number }
  | { type: 'shot'; tool: ToolId; x: number; y: number; z: number; tx: number; ty: number; tz: number }
  | { type: 'launch'; x: number; y: number; z: number; dx: number; dz: number }
  | { type: 'pull'; x: number; y: number; z: number; radius: number }
  | { type: 'lightning'; x: number; y: number; z: number }
  | { type: 'wave'; index: number; total: number }
  | { type: 'discovery'; key: string }
  | { type: 'end'; won: boolean };

export class GameEvents {
  constructor(private readonly session: Session) {}

  private arcs = new Map<number, Int32Array>();
  readonly burning = new Set<number>();
  readonly charged = new Set<number>();
  private readonly devoured = new Set<number>();
  private readonly frozen = new Set<number>();
  private readonly liveWater = new Set<number>();
  private tmp = [0, 0, 0];
  /** 提交前用编译好的规律筛选候选，提交后再按移除事件和最终电量生成特效。 */
  observeRules(): void {
    const devour = this.session.defs.project.definitions.modifiers.find(m => m.name === 'Devour');
    if (!devour || typeof devour.target !== 'object') throw new Error('缺少范围规律 Devour');
    const heart = this.session.heartPoint;
    const devourRadius = devour.target.radius;
    const devourSource = { all: devour.requirements };
    const devourTarget = { all: devour.targetRequirements };
    const arc = this.session.defs.project.definitions.modifiers.find(m => m.name === 'Arc');
    if (!arc || typeof arc.target !== 'object') throw new Error('缺少范围规律 Arc');
    const radius = arc.target.radius + 0.1; // 电弧特效略宽于作用范围
    const source = { all: arc.requirements };
    let nearby = new Int32Array(0);
    this.session.driver.observe({ name: 'GameObservations', step: ctx => {
      // 在移除前用编译后的条件和心核实际位置匹配，避免把心核旁的其他死亡算成吞噬。
      this.devoured.clear();
      if (nearby.length < this.session.view.pointCount) nearby = new Int32Array(this.session.view.pointCount * 2);
      if (ctx.isActive(heart) && matches(ctx, devourSource, heart)) {
        const n = ctx.nearby(heart, devourRadius, nearby);
        for (let i = 0; i < n; i++) {
          const p = nearby[i]!;
          if (matches(ctx, devourTarget, p, heart)) this.devoured.add(p);
        }
      }
      this.arcs.clear();
      for (let i = 0; i < ctx.activeCount; i++) {
        const c = ctx.activeAt(i);
        if (!matches(ctx, source, c)) continue;
        const n = ctx.nearby(c, radius, nearby);
        this.arcs.set(c, nearby.slice(0, n));
      }
    } });
  }

  onRemoved(r: { point: number; object: number; x: number; y: number; z: number }): void {
    const mat = this.session.materialAt(r.point);
    const v = this.session.view, T = this.session.defs.tag, A = this.session.defs.attr;
    // 烧尽的那一步，BurnOut 已把 Burning 换成 Charred，BurnAway 随后移除了这个点
    const burned = (v.hasTag(r.point, T.Burning) || v.hasTag(r.point, T.Charred)) && (v.attribute(r.point, A.Fuel) ?? 1) <= 0;
    const foe = this.session.foes.get(r.point);
    if (foe) {
      foe.alive = false;
      this.session.foes.delete(r.point);
      this.session.foeObjects.delete(foe.object);
      // 被心核吞没的不算击杀
      if (this.devoured.has(r.point)) {
        this.session.emit({ type: 'devoured', x: r.x, y: r.y, z: r.z, kind: foe.kind });
        this.session.emit({ type: 'removed', point: r.point, material: mat, x: r.x, y: r.y, z: r.z, burned });
        return;
      }
      const reward = foe.info.reward;
      this.session.stats.kills++;
      this.session.kills[foe.kind] = (this.session.kills[foe.kind] ?? 0) + 1;
      this.session.emit({ type: 'kill', x: r.x, y: r.y, z: r.z, kind: foe.kind, reward });
      if (v.hasTag(r.point, T.Frozen)) this.session.discover('shatter');
    }
    // 爆炸：引信烧完时被移除的火药与陨星（被震碎的不算）
    const explosive = v.hasTag(r.point, T.Explosive), cataclysm = v.hasTag(r.point, T.Cataclysm), shell = v.hasTag(r.point, T.Shell);
    if ((explosive || cataclysm || shell) && burned) {
      const big = cataclysm;
      const radius = big ? 5 : shell ? 2.2 : 3.3;
      this.session.stats.explosions++;
      this.session.emit({ type: 'explosion', x: r.x, y: r.y, z: r.z, radius, big });
      if (!this.session.replay) this.blast(r.x, r.y, r.z, radius, big ? 16 : shell ? 7 : 10, r.object);
      this.recentBlasts.push(this.session.tick);
      this.recentBlasts = this.recentBlasts.filter(t => this.session.tick - t < PHYSICS_HZ);
      if (this.recentBlasts.length >= 3) this.session.discover('chain');
    }
    if (mat === 'Levistone') this.session.discover('levitator');
    if (mat === 'ThinIce') this.session.discover('thinice');
    if ((mat === 'Plank' || mat === 'Beam') && burned) this.session.discover('bridge');
    this.session.emit({ type: 'removed', point: r.point, material: mat, x: r.x, y: r.y, z: r.z, burned });
  }
  private recentBlasts: number[] = [];

  syncPoints(): void {
    const v = this.session.view, A = this.session.defs.attr, T = this.session.defs.tag;
    for (const p of this.session.driver.dirty) {
      const alive = !!v.pointAlive[p];
      const foe = this.session.foes.get(p);
      if (foe) {
        const hp = v.attribute(p, A.Health) ?? 0;
        if (hp < foe.hp - 0.5) foe.hit = this.session.tick;
        foe.hp = hp;
        foe.speed = v.attribute(p, A.Speed) ?? 1;
      }
      const charged = alive && (v.attribute(p, A.Charge) ?? 0) > 30;
      if (charged) this.charged.add(p);
      else this.charged.delete(p);
      if (alive && v.hasTag(p, T.Burning)) {
        if (!this.session.planning && !this.burning.has(p) && this.session.visualRng.next() < 0.25) {
          v.pointPosition(p, this.tmp);
          this.session.emit({ type: 'ignite', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]! });
        }
        this.burning.add(p);
      } else this.burning.delete(p);
      if (this.session.planning) continue;
      if (alive && v.hasTag(p, T.Frozen)) {
        if (!this.frozen.has(p)) {
          v.pointPosition(p, this.tmp);
          this.session.emit({ type: 'freeze', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]! });
          if (v.hasTag(p, T.Water)) this.session.discover('icebridge');
        }
        this.frozen.add(p);
      } else this.frozen.delete(p);
      if (charged && v.hasTag(p, T.Water)) this.liveWater.add(p);
      else this.liveWater.delete(p);
      if (alive && v.hasTag(p, T.Crust) && this.session.materialAt(p) === 'Lava') this.session.discover('crust');
    }
    this.session.driver.dirty.clear();
  }

  update(): void {
    this.syncPoints();
    const v = this.session.view, A = this.session.defs.attr;
    this.session.stats.peakBurning = Math.max(this.session.stats.peakBurning, this.burning.size);
    if (this.burning.size > 24) this.session.discover('wildfire');
    if (this.liveWater.size > 3) this.session.discover('shockwater');
    for (const [c, candidates] of this.arcs) {
      if (!v.pointAlive[c]) continue;
      const targets: [number, number, number][] = [];
      for (const p of candidates) {
        if (!v.pointAlive[p] || (v.attribute(p, A.Charge) ?? 0) < 60) continue;
        const pos: [number, number, number] = [0, 0, 0];
        v.pointPosition(p, pos);
        targets.push(pos);
        if (targets.length === 24) break;
      }
      v.pointPosition(c, this.tmp);
      this.session.emit({ type: 'arc', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]!, targets });
    }
  }

  /** 爆炸：给范围内的动态物体径向冲量 */
  private blast(x: number, y: number, z: number, radius: number, power: number, skip: number): void {
    const v = this.session.view, t = v.transforms;
    for (const o of this.session.driver.dynamicObjects) {
      if (o === skip) continue;
      const ox = t[o * TRANSFORM_STRIDE]!, oy = t[o * TRANSFORM_STRIDE + 1]!, oz = t[o * TRANSFORM_STRIDE + 2]!;
      let dx = ox - x, dy = oy - y, dz = oz - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;
      const len = dist || 1;
      dx /= len; dy /= len; dz /= len;
      dy = Math.max(dy, 0) + 0.75;
      const n = Math.hypot(dx, dy, dz);
      const k = Math.pow(1 - dist / radius, 0.6) * power;
      const m = v.objectMass(o);
      // 重物不会飞得像轻物一样远
      const vel = k / Math.max(1, Math.sqrt(m * 1.2));
      this.session.impulse(o, m * vel * dx / n, m * vel * dy / n, m * vel * dz / n);
    }
  }
}
