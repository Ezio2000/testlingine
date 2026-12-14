import { PointSet } from '@ningine/game';
import type { Session } from './session';
import { MODIFIER_APPLIED, PHYSICS_HZ, TRANSFORM_STRIDE } from '@ningine/core';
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
  constructor(private readonly session: Session) {
    this.liveWater = new PointSet(session.driver, p => this.charged.has(p) && session.view.hasTag(p, session.defs.tag.Water),
      { attributes: ['Charge'], tags: ['Water'] });
  }

  readonly burning = new Set<number>();
  readonly charged = new Set<number>();
  private readonly frozen = new Set<number>();
  private readonly liveWater: PointSet;
  private tmp = [0, 0, 0];

  onRemoved(r: { point: number; object: number; x: number; y: number; z: number }): void {
    const mat = this.session.materialAt(r.point);
    const v = this.session.view, T = this.session.defs.tag, A = this.session.defs.attr;
    // 烧尽的那一步，BurnOut 已把 Burning 换成 Charred，BurnAway 随后移除了这个点
    const burned = (v.hasTag(r.point, T.Burning) || v.hasTag(r.point, T.Charred)) && (v.attribute(r.point, A.Fuel) ?? 1) <= 0;
    const foe = this.session.foes.get(r.point);
    if (foe) {
      this.session.foes.delete(r.point);
      // 被心核吞没的不算击杀
      if (v.events.some(e => e.kind === MODIFIER_APPLIED && e.modifier === 'Devour' &&
          e.point === this.session.heartPoint && e.other === r.point)) {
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
    for (const p of this.session.changes.pending) {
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
      if (alive && v.hasTag(p, T.Crust) && this.session.materialAt(p) === 'Lava') this.session.discover('crust');
    }
    this.session.changes.pending.clear();
  }

  update(): void {
    this.syncPoints();
    const v = this.session.view;
    this.session.stats.peakBurning = Math.max(this.session.stats.peakBurning, this.burning.size);
    if (this.burning.size > 24) this.session.discover('wildfire');
    if (this.liveWater.points.size > 3) this.session.discover('shockwater');
    // CoilVent 保留空放时的闪光，每个实际生效的 Arc 才产生一条连线。
    const arcs = new Map<number, [number, number, number][]>();
    for (const e of v.events) {
      if (e.kind !== MODIFIER_APPLIED || (e.modifier !== 'Arc' && e.modifier !== 'CoilVent')) continue;
      if (!v.pointAlive[e.point]) continue;
      let targets = arcs.get(e.point);
      if (!targets) arcs.set(e.point, targets = []);
      if (e.modifier === 'Arc' && targets.length < 24) {
        const pos: [number, number, number] = [0, 0, 0];
        v.pointPosition(e.other, pos);
        targets.push(pos);
      }
    }
    for (const [c, targets] of arcs) {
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
      this.session.driver.impulse(o, m * vel * dx / n, m * vel * dy / n, m * vel * dz / n);
    }
  }
}
