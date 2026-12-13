import type { Session } from './session';
import { PHYSICS_HZ, TRANSFORM_STRIDE, type Vec3 } from '@ningine/core';
import { ENEMY_KINDS, type EnemyKind } from '../levels/types';
import type { Overrides } from '../core/defs';
import { KINDS, type KindInfo } from './kinds';

const G = 9.81;
// 非负 requestId 留给装置。负编号同时记录序号和种类，回放无需重跑波次。
const KIND_STRIDE = 256;
if (ENEMY_KINDS.length > KIND_STRIDE) throw new Error('敌人种类超出生成日志的编号范围');

export interface Foe {
  kind: EnemyKind;
  info: KindInfo;
  object: number;
  core: number;
  wings: number[];
  mass: number;
  born: number;
  lastHop: number;
  phase: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number;
  hp: number;
  hpMax: number;
  hit: number;
  grounded: boolean;
  speed: number;
  node: number;
  best: number;
  bestTick: number;
  kickTick?: number;
}

export class Enemies {
  constructor(private readonly session: Session) {}

  private tmp = [0, 0, 0];
  private serial = 0;

  spawn(kind: EnemyKind, position: Vec3, over?: Overrides): void {
    const requestId = -(this.serial++ * KIND_STRIDE + ENEMY_KINDS.indexOf(kind) + 1);
    this.session.driver.spawn(this.session.prefab(KINDS[kind].prefab, position, over), requestId);
  }

  /** 仅旧回放缺少敌人请求编号，按当时预制体的核心材料识别。 */
  private legacyKind(points: readonly number[]): EnemyKind | undefined {
    const { view, defs } = this.session;
    if (!points.some(p => view.hasTag(p, defs.tag.Enemy))) return;
    return ENEMY_KINDS.find(kind => {
      const prefab = defs.project.prefabs[KINDS[kind].prefab]!;
      const i = prefab.parts.core ?? prefab.parts.body!;
      return points[i] !== undefined && view.pointMaterial[points[i]!] === prefab.points[i]!.material;
    });
  }

  bind(requestId: number | undefined, object: number, points: readonly number[]): void {
    const kind = requestId === undefined ? this.legacyKind(points) : ENEMY_KINDS[(-requestId - 1) % KIND_STRIDE];
    if (!kind) return;
    const v = this.session.view, d = this.session.defs;
    const info = KINDS[kind];
    const { parts } = d.project.prefabs[info.prefab]!;
    const core = points[parts.core ?? parts.body!];
    if (core === undefined) throw new Error('缺少敌人核心 ' + info.prefab);
    const mass = v.objectMass(object);
    const hp = v.attribute(core, d.attr.Health) ?? 1;
    const o = object * TRANSFORM_STRIDE;
    this.session.foeObjects.add(object);
    this.session.foes.set(core, {
      kind, info, object, core,
      wings: [parts.wingL, parts.wingR].flatMap(index => index === undefined ? [] : [points[index]!]),
      mass, born: this.session.tick, lastHop: this.session.tick, phase: Math.floor(this.session.rng.next() * 12),
      x: v.transforms[o]!, y: v.transforms[o + 1]!, z: v.transforms[o + 2]!, vx: 0, vy: 0, vz: 0,
      yaw: this.session.visualRng.range(-Math.PI, Math.PI), hp, hpMax: hp, hit: -10, grounded: false, speed: 1,
      node: -1, best: Infinity, bestTick: this.session.tick,
    });
    this.session.emit({ type: 'spawn', kind, x: v.transforms[o]!, y: v.transforms[o + 1]!, z: v.transforms[o + 2]! });
  }

  onSplit(object: number): void {
    for (const p of this.session.view.objectPoints(object)) {
      const foe = this.session.foes.get(p);
      if (!foe) continue;
      this.session.foeObjects.delete(foe.object);
      this.session.foeObjects.add(object);
      foe.object = object;
    }
  }

  sync(): void {
    const v = this.session.view;
    for (const foe of this.session.foes.values()) {
      foe.mass = v.objectMass(foe.object);
      v.pointPosition(foe.core, this.tmp);
      foe.x = this.tmp[0]!; foe.y = this.tmp[1]!; foe.z = this.tmp[2]!;
      v.objectVelocity(foe.object, this.tmp);
      foe.vx = this.tmp[0]!; foe.vy = this.tmp[1]!; foe.vz = this.tmp[2]!;
      const sp = Math.hypot(foe.vx, foe.vz);
      if (sp > 0.25) {
        const target = Math.atan2(foe.vx, foe.vz);
        let d = target - foe.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        foe.yaw += d * Math.min(1, sp * 0.08);
      }
    }
  }

  control(foe: Foe, tick: number): void {
    if (!this.session.view.pointAlive[foe.core]) return;
    const info = foe.info;
    const speed = foe.speed;
    if (speed <= 0.02) { foe.bestTick = tick; return; }
    // 脚下射线可能落在缝隙中。持续停滞且竖直速度很小时，尝试跳回附近流场。
    if (tick - foe.bestTick > 10 * PHYSICS_HZ && Math.abs(foe.vy) < 0.5 &&
        tick - (foe.kickTick ?? -999) > 2 * PHYSICS_HZ && this.recover(foe, tick)) return;
    const interval = Math.max(1, Math.round(this.session.view.attribute(foe.core, this.session.defs.attr.MoveInterval)! * PHYSICS_HZ));
    if (info.gait === 'fly') {
      if ((tick + foe.phase) % interval !== 0) return;
      const wingsOk = foe.wings.every(w => this.session.view.pointAlive[w] === 1);
      if (!wingsOk) return; // 冻住、被电晕、翅膀烧掉：掉下去
      this.fly(foe, speed, interval / PHYSICS_HZ);
      return;
    }
    if (tick - foe.lastHop < interval) return;
    // 是否着地：身体正下方的射线
    const r = this.session.foeRadius(foe.kind);
    const hit = { body: -1, distance: 0 };
    const down = this.session.view.raycast(foe.x, foe.y - r * 0.98 - 0.02, foe.z, 0, -1, 0, 1.5, hit);
    const gap = down ? hit.distance : 99;
    foe.grounded = gap < 0.16 && Math.abs(foe.vy) < 1.2;
    if (!foe.grounded) return;
    foe.lastHop = tick + Math.floor(this.session.rng.next() * 4);
    const node = this.session.nav.locate(foe.x, foe.y, foe.z, r);
    foe.node = node;
    let tx: number, ty: number, tz: number;
    const h = this.session.level.heart;
    if (node >= 0 && this.session.nav.next[node]! >= 0) {
      const target = this.session.nav.nodes[this.session.nav.next[node]!]!;
      tx = target.x + 0.5; ty = target.y; tz = target.z + 0.5;
      const dist = this.session.nav.dist[node]!;
      if (dist < foe.best - 0.5) { foe.best = dist; foe.bestTick = tick; }
    } else if (node >= 0 && this.session.nav.goals.includes(node)) {
      tx = h.x; ty = h.y; tz = h.z;
      const remaining = Math.hypot(h.x - foe.x, h.z - foe.z);
      if (remaining < foe.best - 0.2) { foe.best = remaining; foe.bestTick = tick; }
    } else {
      // 没有路：径直扑向心核
      tx = h.x; ty = h.y; tz = h.z;
    }
    let dx = tx - foe.x, dz = tz - foe.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    // 停滞时交替向两侧跳脱，保留实体与生命值。
    const stuck = tick - foe.bestTick > 4 * PHYSICS_HZ && tick - (foe.kickTick ?? -999) > 2 * PHYSICS_HZ;
    if (stuck) {
      foe.kickTick = tick;
      const side = Math.floor((tick - foe.bestTick) / (2 * PHYSICS_HZ)) % 2 ? 1 : -1;
      [dx, dz] = [0.8 * dx - side * 0.6 * dz, 0.8 * dz + side * 0.6 * dx];
    }
    const vH = info.speed * Math.min(2, speed) * (stuck ? 1.3 : 1);
    const ground = foe.y - r - gap;
    const climb = Math.max(0, ty - ground);
    const lift = info.gait === 'roll' && climb < 0.2 && !stuck ? 0 : this.session.view.attribute(foe.core, this.session.defs.attr.JumpHeight)! + climb + (stuck ? 0.6 : 0);
    const vy = lift > 0 ? Math.sqrt(2 * G * lift) : 0;
    const m = foe.mass;
    if (info.gait === 'roll') {
      const k = 0.45;
      this.session.impulse(foe.object, m * (dx * vH - foe.vx) * k, m * Math.max(0, vy - foe.vy), m * (dz * vH - foe.vz) * k);
    } else {
      this.session.impulse(foe.object, m * (dx * vH - foe.vx), m * (vy - foe.vy), m * (dz * vH - foe.vz));
    }
  }

  private recover(foe: Foe, tick: number): boolean {
    const { nav } = this.session;
    const r = this.session.foeRadius(foe.kind);
    const h = this.session.level.heart;
    const nearHeart = Math.hypot(foe.x - h.x, foe.z - h.z) < 2.5;
    const attempt = Math.floor((tick - foe.bestTick) / (2 * PHYSICS_HZ));
    const target = nearHeart ? { x: h.x - 0.5, y: h.y, z: h.z - 0.5 }
      : nav.landing(foe.x, foe.y - r, foe.z, attempt);
    if (!target) return false;
    const dx = target.x + 0.5 - foe.x, dz = target.z + 0.5 - foe.z;
    const dy = target.y + r - foe.y;
    // 按目标高差计算滞空时间，沿抛物线返回路线，途中仍受碰撞与状态效果影响。
    const lift = Math.max(0, dy) + (nearHeart ? 0.85 : 1.4 + (attempt % 4) * 0.8);
    const vy = Math.sqrt(2 * G * lift);
    const time = (vy + Math.sqrt(2 * G * (lift - dy))) / G;
    const m = foe.mass;
    this.session.impulse(foe.object, m * (dx / time - foe.vx), m * (vy - foe.vy), m * (dz / time - foe.vz));
    foe.kickTick = foe.lastHop = tick;
    return true;
  }

  private fly(foe: Foe, speed: number, dt: number): void {
    const h = this.session.level.heart;
    let dx = h.x - foe.x, dz = h.z - foe.z;
    const flat = Math.hypot(dx, dz) || 1;
    if (flat < foe.best - 0.5) { foe.best = flat; foe.bestTick = this.session.tick; }
    dx /= flat; dz /= flat;
    const alt = flat > 3.5 ? Math.max(this.session.cruise, h.y + (foe.info.altitude ?? 3)) : h.y + 1.2;
    const vH = foe.info.speed * Math.min(2, speed);
    const bob = Math.sin((this.session.tick + foe.phase * 13) * 0.09) * 0.6;
    const vyDes = Math.max(-2.5, Math.min(2.5, (alt - foe.y) * 1.4 + bob));
    const m = foe.mass;
    const k = 0.5;
    this.session.impulse(foe.object,
      m * (dx * vH - foe.vx) * k,
      m * ((vyDes - foe.vy) * k + G * dt),
      m * (dz * vH - foe.vz) * k);
  }
}
