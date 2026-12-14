import type { Session } from './session';
import { MODIFIER_APPLIED, OBJECT_SPLIT, POINT_REMOVED, PHYSICS_HZ, type SimEvent } from '@ningine/core';
import { visibleDamage } from '../contracts';

export class GameEvents {
  private readonly changes;
  readonly heartMax: number;
  heartHp: number;

  constructor(private readonly session: Session) {
    this.changes = session.driver.watchPoints({ attributes: ['Health', 'Speed', 'Charge'] });
    this.heartHp = this.heartMax = session.driver.attribute(session.heartPoint, 'Health')!;
  }

  dispose(): void {
    this.changes.dispose();
    this.burning.clear();
    this.charged.clear();
    this.frozen.clear();
  }

  explosions = 0;
  peakBurning = 0;
  readonly burning = new Set<number>();
  readonly charged = new Set<number>();
  private readonly frozen = new Set<number>();
  private readonly tmp: [number, number, number] = [0, 0, 0];

  private at(point: number, pos = this.tmp) {
    this.session.view.pointPosition(point, pos);
    return pos;
  }

  private cue(type: 'split' | 'ignite' | 'freeze', point: number) {
    const [x, y, z] = this.at(point);
    this.session.emit({ type, x, y, z });
  }

  /** 规划和战斗共用物理回执，只有实战与回放需要结算伤害。 */
  event(event: SimEvent): void {
    const { point, object, position } = event;
    if (event.kind === OBJECT_SPLIT) return this.cue('split', point);
    if (event.kind !== POINT_REMOVED || !position) return;
    if (this.session.planning) return;
    const [x, y, z] = position;
    const mat = this.session.materialAt(point);
    const v = this.session.view, T = this.session.defs.tag, A = this.session.defs.attr;
    // 烧尽的那一步，BurnOut 已把 Burning 换成 Charred，BurnAway 随后移除了这个点
    const fuel = v.attribute(point, A.Fuel);
    const burned = (v.hasTag(point, T.Burning) || v.hasTag(point, T.Charred)) && fuel !== null && fuel <= 0;
    const removed = { type: 'removed' as const, point, material: mat, x, y, z, burned };
    const foe = this.session.foes.get(point);
    if (foe) {
      // 被心核吞没的不算击杀
      if (v.events.some(e => e.kind === MODIFIER_APPLIED && e.modifier === 'Devour' &&
          e.point === this.session.heartPoint && e.other === point)) {
        this.session.emit({ type: 'devoured', x, y, z, kind: foe.kind });
        return this.session.emit(removed);
      }
      const reward = foe.info.reward;
      this.session.kills[foe.kind] = (this.session.kills[foe.kind] ?? 0) + 1;
      this.session.emit({ type: 'kill', x, y, z, kind: foe.kind, reward });
      if (v.hasTag(point, T.Frozen)) this.session.discover('shatter');
    }
    // 爆炸：引信烧完时被移除的火药与陨星（被震碎的不算）
    const explosive = v.hasTag(point, T.Explosive), cataclysm = v.hasTag(point, T.Cataclysm), shell = v.hasTag(point, T.Shell);
    if ((explosive || cataclysm || shell) && burned) {
      const big = cataclysm;
      // 桶和陨星的物理冲击范围大于伤害半径，炮弹两者一致。
      const radius = big ? 5 : shell ? this.session.defs.radius('ShellBlast') : 3.3;
      this.explosions++;
      this.session.emit({ type: 'explosion', x, y, z, radius, big });
      if (!this.session.replay) this.blast(x, y, z, radius, big ? 16 : shell ? 7 : 10, object);
      this.recentBlasts.push(this.session.tick);
      this.recentBlasts = this.recentBlasts.filter(t => this.session.tick - t < PHYSICS_HZ);
      if (this.recentBlasts.length >= 3) this.session.discover('chain');
    }
    if (mat === 'Levistone') this.session.discover('levitator');
    if (mat === 'ThinIce') this.session.discover('thinice');
    if ((mat === 'Plank' || mat === 'Beam') && burned) this.session.discover('bridge');
    this.session.emit(removed);
  }
  private recentBlasts: number[] = [];

  syncPoints(): void {
    const v = this.session.view, A = this.session.defs.attr, T = this.session.defs.tag;
    for (const p of this.changes.pending) {
      const alive = !!v.pointAlive[p];
      const foe = this.session.foes.get(p);
      if (foe) {
        const hp = v.attribute(p, A.Health)!;
        if (visibleDamage(foe.hp, hp)) foe.hit = this.session.tick;
        foe.hp = hp;
        foe.pose.speed = v.attribute(p, A.Speed)!;
      }
      const charged = alive && (v.attribute(p, A.Charge) ?? 0) > 30;
      if (charged) this.charged.add(p);
      else this.charged.delete(p);
      if (alive && v.hasTag(p, T.Burning)) {
        if (!this.session.planning && !this.burning.has(p) && this.session.visualRng.next() < 0.25) this.cue('ignite', p);
        this.burning.add(p);
      } else this.burning.delete(p);
      if (this.session.planning) continue;
      if (alive && v.hasTag(p, T.Frozen)) {
        if (!this.frozen.has(p)) {
          this.cue('freeze', p);
          if (v.hasTag(p, T.Water)) this.session.discover('icebridge');
        }
        this.frozen.add(p);
      } else this.frozen.delete(p);
      if (alive && v.hasTag(p, T.Crust) && this.session.materialAt(p) === 'Lava') this.session.discover('crust');
    }
    this.changes.pending.clear();
  }

  update(): void {
    const { view: v, heartPoint } = this.session;
    if (this.changes.pending.has(heartPoint)) {
      const hp = v.pointAlive[heartPoint] ? this.session.driver.attribute(heartPoint, 'Health')! : 0;
      if (hp < this.heartHp - 1e-3) this.session.emit({ type: 'heartHit', damage: this.heartHp - hp, hp });
      this.heartHp = hp;
    }
    this.syncPoints();
    this.peakBurning = Math.max(this.peakBurning, this.burning.size);
    if (this.burning.size > 24) this.session.discover('wildfire');
    if (this.charged.size > 3) {
      let wet = 0;
      for (const p of this.charged) if (v.hasTag(p, this.session.defs.tag.Water) && ++wet > 3) {
        this.session.discover('shockwater');
        break;
      }
    }
    // CoilVent 保留空放时的闪光，每个实际生效的 Arc 才产生一条连线。
    const arcs = new Map<number, [number, number, number][]>();
    for (const e of v.events) {
      if (e.kind !== MODIFIER_APPLIED || (e.modifier !== 'Arc' && e.modifier !== 'CoilVent')) continue;
      if (!v.pointAlive[e.point]) continue;
      let targets = arcs.get(e.point);
      if (!targets) arcs.set(e.point, targets = []);
      if (e.modifier === 'Arc' && targets.length < 24) targets.push(this.at(e.other, [0, 0, 0]));
    }
    for (const [c, targets] of arcs) {
      const [x, y, z] = this.at(c);
      this.session.emit({ type: 'arc', x, y, z, targets });
    }
  }

  /** 爆炸：给范围内的动态物体径向冲量 */
  private blast(x: number, y: number, z: number, radius: number, power: number, skip: number): void {
    const v = this.session.view;
    for (const hit of this.session.driver.query.dynamicWithin([x, y, z], radius)) {
      const { object: o, distance: dist } = hit;
      if (o === skip) continue;
      let { dx, dy, dz } = hit;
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
