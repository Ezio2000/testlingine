import type { Defs } from '../core/defs';
import type { Session } from './session';
import { PHYSICS_HZ, PHYSICS_STEPS_PER_RULE_STEP, TRANSFORM_STRIDE, type Quat } from '@ningine/core';
import type { ToolId } from '../levels/types';
import type { Foe } from './enemies';
import { BIG_KINDS, TOOLS } from './kinds';

const G = 9.81;

/** 开战后的装置状态（火药桶、滚石、鼓风机、信标由宿主驱动，其余全靠规律） */
export interface Device {
  tool: ToolId;
  /** 主部位点：火药桶、滚石、塔与风机的底座、信标石 */
  point: number;
  /** 会转向目标的部位（弩、炮管、喷火罐、风口）；没有就是主部位 */
  head: number;
  yaw: number;
  /** 当前瞄准的方向（画面用） */
  aim: number;
  phase: number;
  ready: number;
  cooldown: number;
  spent: boolean;
}

function mainPart(parts: Readonly<Record<string, number>>): number {
  const primary = parts.a_base ?? parts.base ?? parts.basin ?? parts.a;
  if (primary !== undefined) return primary;
  const indices = Object.values(parts);
  if (indices.length === 1) return indices[0]!;
  throw new Error(`未指定装置主部位：${Object.keys(parts).join(', ')}`);
}

export function previewRange(defs: Defs, tool: ToolId): number {
  const info = TOOLS[tool];
  if (info.rangeRule) return defs.nearbyRule(info.rangeRule).radius;
  if (info.previewDistance !== undefined) return info.previewDistance;
  const prefab = defs.project.prefabs[info.prefab]!;
  const point = prefab.points[mainPart(prefab.parts)]!;
  const radius = (point.initial ?? defs.project.definitions.materials[point.material]!).values[defs.attr.TriggerRadius];
  if (radius == null) throw new Error('缺少装置范围 ' + info.prefab);
  return radius;
}

export class Devices {
  constructor(private readonly session: Session) {}

  private tmp = [0, 0, 0];
  bindDevice(i: number, points: readonly number[]): void {
    const p = this.session.placements[i];
    if (!p) return;
    const parts = this.session.defs.project.prefabs[TOOLS[p.tool].prefab]!.parts;
    const point = points[mainPart(parts)]!;
    const head = points[parts.b_head ?? parts.b_barrel ?? parts.b_tank ?? parts.horn ?? -1] ?? point;
    const cooldown = Math.max(1, Math.round((this.session.view.attribute(point, this.session.defs.attr.Cooldown) ?? 0) * PHYSICS_HZ));
    this.session.devices.push({ tool: p.tool, point, head, yaw: p.yaw, aim: p.yaw,
      phase: (i * 47) % cooldown, ready: 0, cooldown, spent: false });
  }

  private radius(d: Device): number {
    return this.session.view.attribute(d.point, this.session.defs.attr.TriggerRadius)!;
  }

  private candidates = new Int32Array(0);
  // 用包围球取候选，水平射程和上下限仍按各装置的规则判断。
  private *nearFoes(d: Device, height: number, point = d.point): Iterable<Foe> {
    if (!this.session.foes.size) return;
    const v = this.session.view;
    if (!v.pointAlive[point]) { yield* this.session.foes.values(); return; }
    if (this.candidates.length < v.pointCount) this.candidates = new Int32Array(v.pointCount * 2);
    const count = v.nearby(point, Math.hypot(this.radius(d), height), this.candidates);
    for (let i = 0; i < count; i++) {
      const foe = this.session.foes.get(this.candidates[i]!);
      if (foe) yield foe;
    }
  }

  devicesTick(tick: number): void {
    if (this.session.state !== 'playing') return;
    const scan = tick % PHYSICS_STEPS_PER_RULE_STEP === 0;
    for (const d of this.session.devices) {
      if (d.spent || tick < d.ready || !this.session.view.pointAlive[d.point]) continue;
      if (d.tool === 'gust') { if ((tick + d.phase) % d.cooldown === 0) this.fanGust(d); continue; }
      if (d.tool === 'ballista') { this.ballista(d, tick); continue; }
      if (d.tool === 'flamer') { if ((tick + d.phase) % d.cooldown === 0) this.flamer(d, tick); continue; }
      if (d.tool === 'well') { if ((tick + d.phase) % d.cooldown === 0) this.wellPull(d); continue; }
      if (!scan) continue;
      if (d.tool === 'mortar') { this.mortar(d, tick); continue; }
      if (d.tool === 'pad') { this.padCheck(d, tick); continue; }
      if (d.tool === 'keg') this.kegCheck(d);
      else if (d.tool === 'boulder') this.rollerCheck(d, tick);
      else if (d.tool === 'meteor') this.beaconCheck(d);
    }
  }

  /** 火药桶：三个以上的敌人挤在 2 米内，或者大块头贴近，就点燃引信 */
  private kegCheck(d: Device): void {
    const v = this.session.view, p = this.tmp;
    v.pointPosition(d.point, p);
    let n = 0, big = false;
    for (const f of this.nearFoes(d, 1.6)) {
      if (!f.alive || f.info.gait === 'fly' || Math.abs(f.y - p[1]!) > 1.6) continue;
      const dist = Math.hypot(f.x - p[0]!, f.z - p[2]!);
      if (dist < this.radius(d)) n++;
      if (dist < 1.7 && BIG_KINDS.has(f.kind)) big = true;
    }
    if (n < this.session.view.attribute(d.point, this.session.defs.attr.TriggerCount)! && !big) return;
    // 只加热现有部位，是否着火由 Ignite 与湿度决定。
    this.session.driver.command({ type: 'setAttribute', point: d.point, attribute: this.session.defs.attr.Temperature, value: 700 });
    d.spent = true;
    this.session.emit({ type: 'fuse', x: p[0]!, y: p[1]!, z: p[2]! });
  }

  /** 滚石：停稳时，4.5 米内同一高度附近有敌人，就朝最近的那个滚过去 */
  private rollerCheck(d: Device, tick: number): void {
    const v = this.session.view, p = this.tmp;
    const o = v.pointObject[d.point]!;
    v.objectVelocity(o, p);
    if (Math.hypot(...p) > 0.8) return;
    v.pointPosition(d.point, p);
    const best = this.nearest(d, p, 1.8, true);
    if (!best) return;
    // 瞄准敌人半秒后的位置
    const tx = best.x + best.vx * 0.5 - p[0]!, tz = best.z + best.vz * 0.5 - p[2]!;
    const len = Math.hypot(tx, tz) || 1;
    const m = v.objectMass(o);
    this.session.impulse(o, m * tx / len * 7.5, m * 1.4, m * tz / len * 7.5);
    d.ready = tick + d.cooldown;
    this.session.emit({ type: 'roll', x: p[0]!, y: p[1]!, z: p[2]! });
  }

  /** 鼓风机：朝风口方向的一个扇形里，所有动态物体被推开、掀起 */
  private fanGust(d: Device): void {
    const v = this.session.view, t = v.transforms, p = this.tmp;
    const horn = d.head;
    v.pointPosition(v.pointAlive[horn] ? horn : d.point, p);
    const ox = p[0]!, oy = p[1]!, oz = p[2]!;
    const dx = Math.sin(d.yaw), dz = Math.cos(d.yaw);
    const L = this.radius(d);
    const self = v.pointObject[d.point];
    for (const o of this.session.driver.dynamicObjects) {
      if (o === self) continue;
      const rx = t[o * TRANSFORM_STRIDE]! - ox, ry = t[o * TRANSFORM_STRIDE + 1]! - oy, rz = t[o * TRANSFORM_STRIDE + 2]! - oz;
      const along = rx * dx + rz * dz;
      if (along < 0.1 || along > L || ry < -2.5 || ry > 3.5) continue;
      const side = Math.abs(rx * dz - rz * dx);
      if (side > 0.7 + along * 0.32) continue;
      const m = v.objectMass(o);
      const k = 8 * (1 - (along / L) * 0.45) / Math.max(1, Math.sqrt(m * 1.2));
      this.session.impulse(o, m * dx * k, m * k * 0.32, m * dz * k);
    }
    this.session.emit({ type: 'gust', x: ox, y: oy, z: oz, radius: L, dx, dz });
  }

  /** 星坠信标：3 个以上的敌人（含飞行的）聚在 3.2 米内，或巨物靠近，就召来陨星，信标随之碎裂 */
  private beaconCheck(d: Device): void {
    const v = this.session.view, p = this.tmp;
    v.pointPosition(d.point, p);
    let n = 0, cx = 0, cz = 0, vx = 0, vz = 0;
    let big: Foe | null = null;
    for (const f of this.nearFoes(d, 5)) {
      if (!f.alive || Math.abs(f.y - p[1]!) > 5) continue;
      const dist = Math.hypot(f.x - p[0]!, f.z - p[2]!);
      if (dist > this.radius(d)) continue;
      n++; cx += f.x; cz += f.z; vx += f.vx; vz += f.vz;
      if (BIG_KINDS.has(f.kind) && dist < 3) big = f;
    }
    if (n < this.session.view.attribute(d.point, this.session.defs.attr.TriggerCount)! && !big) return;
    const tx = big ? big.x + big.vx : cx / n + vx / n, tz = big ? big.z + big.vz : cz / n + vz / n;
    const gy = this.session.groundAt(tx, tz, p[1]! + 6) ?? p[1]!;
    this.meteor(tx, gy, tz);
    this.session.driver.command({ type: 'remove', object: v.pointObject[d.point]! });
    d.spent = true;
    this.session.emit({ type: 'beacon', x: p[0]!, y: p[1]!, z: p[2]!, tx, ty: gy, tz });
  }

  private nearest(device: Device, pos: number[], dy: number, ground: boolean, offset = 0): Foe | null {
    const x = pos[0]!, y = pos[1]! + offset, z = pos[2]!;
    let best: Foe | null = null, bestD = this.radius(device);
    for (const f of this.nearFoes(device, dy + Math.abs(offset), device.head)) {
      if (!f.alive || (ground && f.info.gait === 'fly') || Math.abs(f.y - y) > dy) continue;
      const d = Math.hypot(f.x - x, f.z - z);
      if (d < bestD) { bestD = d; best = f; }
    }
    return best;
  }

  /** 弩塔：每 0.9 秒朝最近的敌人（含飞行的）射出一支真实飞行的弩箭 */
  private ballista(d: Device, tick: number): void {
    const v = this.session.view, p = this.tmp;
    v.pointPosition(d.head, p);
    const sx = p[0]!, sy = p[1]! + 0.1, sz = p[2]!;
    const f = this.nearest(d, p, 7, false, 0.1);
    if (!f) return;
    const speed = 24;
    let t = Math.hypot(f.x - sx, f.y - sy, f.z - sz) / speed;
    const tx = f.x + f.vx * t, ty = f.y + f.vy * t * 0.5, tz = f.z + f.vz * t;
    t = Math.max(0.05, Math.hypot(tx - sx, ty - sy, tz - sz) / speed);
    const dx = tx - sx, dz = tz - sz, h = Math.hypot(dx, dz) || 1;
    const vx = dx / t, vz = dz / t, vy = (ty - sy) / t + 0.5 * G * t;
    const yaw = Math.atan2(dx, dz), pitch = Math.atan2(vy, Math.hypot(vx, vz));
    // 箭从弩臂前方出膛，不和塔身重叠
    const ox = sx + (dx / h) * 1.0, oz = sz + (dz / h) * 1.0;
    const desc = { ...this.session.prefab('Bolt', [ox, sy, oz]), rotation: yawPitch(yaw, pitch) };
    this.session.launch(desc, vx, vy, vz);
    d.aim = yaw;
    d.ready = tick + d.cooldown;
    this.session.emit({ type: 'shot', tool: 'ballista', x: ox, y: sy, z: oz, tx, ty, tz });
  }

  /** 臼炮：每 2.7 秒朝 3~11 米内最密的地面敌群抛一发炮弹，引信按飞行时间截好 */
  private mortar(d: Device, tick: number): void {
    const v = this.session.view, p = this.tmp;
    v.pointPosition(d.head, p);
    const sx = p[0]!, sy = p[1]! + 0.6, sz = p[2]!;
    // 密度按水平距离计算，射程外和不同高度的邻居也计入。
    const foes = [...this.session.foes.values()].filter(f => f.alive && f.info.gait !== 'fly');
    let best: Foe | null = null, bestN = 0;
    for (const f of foes) {
      const dist = Math.hypot(f.x - sx, f.z - sz);
      if (dist < 3 || dist > this.radius(d) || f.y < sy - 9) continue;
      let n = 0;
      for (const g of foes) if (Math.hypot(g.x - f.x, g.z - f.z) < 2) n++;
      if (n > bestN) { bestN = n; best = f; }
    }
    if (!best) return;
    const T = 0.95 + Math.hypot(best.x - sx, best.z - sz) * 0.07;
    const tx = best.x + best.vx * T * 0.85, tz = best.z + best.vz * T * 0.85;
    const ty = this.session.groundAt(tx, tz, best.y + 2) ?? best.y;
    const vx = (tx - sx) / T, vz = (tz - sz) / T, vy = (ty + 0.2 - sy + 0.5 * G * T * T) / T;
    const desc = this.session.prefab('Shell', [sx, sy, sz], { attrs: { Fuel: T + 0.04 } });
    this.session.launch(desc, vx, vy, vz);
    d.aim = Math.atan2(tx - sx, tz - sz);
    d.ready = tick + d.cooldown;
    this.session.emit({ type: 'shot', tool: 'mortar', x: sx, y: sy, z: sz, tx, ty, tz });
  }

  /** 喷火塔：敌人进入 3.8 米就每 0.3 秒喷出两团火焰（真实的燃烧点，落到哪儿烧到哪儿） */
  private flamer(d: Device, tick: number): void {
    const v = this.session.view, p = this.tmp;
    v.pointPosition(d.head, p);
    const sx = p[0]!, sy = p[1]!, sz = p[2]!;
    const f = this.nearest(d, p, 2.5, true);
    if (!f) return;
    const dx = f.x - sx, dz = f.z - sz, h = Math.hypot(dx, dz) || 1;
    d.aim = Math.atan2(dx, dz);
    for (let k = 0; k < 2; k++) {
      const a = (this.session.rng.next() - 0.5) * 0.4, c = Math.cos(a), s = Math.sin(a);
      const ux = (dx / h) * c - (dz / h) * s, uz = (dx / h) * s + (dz / h) * c;
      const speed = 6.5 + this.session.rng.next() * 2.5;
      const desc = this.session.prefab('FlameJet', [sx + ux * 0.78, sy + 0.05, sz + uz * 0.78]);
      this.session.launch(desc, ux * speed, (f.y - sy) * 0.6 + 1.4, uz * speed);
    }
    d.ready = tick + d.cooldown;
    this.session.emit({ type: 'shot', tool: 'flamer', x: sx, y: sy, z: sz, tx: f.x, ty: f.y, tz: f.z });
  }

  /** 弹射板：踩上来的地面敌人朝板子的方向弹飞（越重的飞得越近） */
  private padCheck(d: Device, tick: number): void {
    const v = this.session.view, p = this.tmp;
    v.pointPosition(d.point, p);
    const dx = Math.sin(d.yaw), dz = Math.cos(d.yaw);
    let fired = false;
    for (const f of this.nearFoes(d, 1.8)) {
      if (!f.alive || f.info.gait === 'fly' || f.y < p[1]! - 0.3 || f.y > p[1]! + 1.8) continue;
      if (Math.hypot(f.x - p[0]!, f.z - p[2]!) > this.radius(d)) continue;
      const k = Math.min(1, 2 / Math.sqrt(Math.max(0.25, f.mass)));
      this.session.impulse(f.object, f.mass * (dx * 5.5 * k - f.vx), f.mass * (9 * k - f.vy), f.mass * (dz * 5.5 * k - f.vz));
      f.lastHop = tick + 30;
      fired = true;
    }
    if (!fired) return;
    d.ready = tick + d.cooldown;
    this.session.emit({ type: 'launch', x: p[0]!, y: p[1]!, z: p[2]!, dx, dz });
  }

  /** 引力石：把 5 米内的敌人（含飞行的）一起拽向自己 */
  private wellPull(d: Device): void {
    const v = this.session.view, p = this.tmp;
    v.pointPosition(d.point, p);
    const R = this.radius(d);
    let n = 0;
    for (const f of this.nearFoes(d, 3.5)) {
      if (!f.alive || Math.abs(f.y - p[1]!) > 3.5) continue;
      const rx = p[0]! - f.x, rz = p[2]! - f.z, dist = Math.hypot(rx, rz);
      if (dist > R || dist < 0.9) continue;
      const s = (0.75 * (2.2 + dist * 0.9)) / dist;
      this.session.impulse(f.object, f.mass * (rx * s - f.vx * 0.5), f.mass * (2.6 - f.vy * 0.5), f.mass * (rz * s - f.vz * 0.5));
      n++;
    }
    if (n) this.session.emit({ type: 'pull', x: p[0]!, y: p[1]!, z: p[2]!, radius: R });
  }

  /** 一颗陨星沿抛物线落在 (x, y, z)，1.35 秒后落地引爆 */
  private meteor(x: number, y: number, z: number): void {
    const T = 1.35;
    const sx = x - 9, sy = y + 24, sz = z - 5;
    const vx = (x - sx) / T, vz = (z - sz) / T;
    const vy = (y + 0.85 - sy + 0.5 * G * T * T) / T;
    const desc = this.session.prefab('Meteor', [sx, sy, sz], { attrs: { Fuel: T + 0.05 } });
    this.session.launch(desc, vx, vy, vz);
  }
}

/** 先绕竖轴转 yaw、再抬头 pitch 的四元数（局部 +z 指向前方） */
function yawPitch(yaw: number, pitch: number): Quat {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(-pitch / 2), sp = Math.sin(-pitch / 2);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
