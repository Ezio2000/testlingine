import {
  ComponentData, intervalTicks, isDue, PHYSICS_STEPS_PER_RULE_STEP,
  type Component, type Entity, type EntityDefinition,
} from '@ningine/game';
import type { Mobile } from './motion';

export interface ActionSpec extends EntityDefinition {
  head?: string;
  cadence?: 'continuous' | 'pulse' | 'rule';
  sense?: { height: number; offset?: number; ground?: boolean; exclusive?: boolean; large?: number; minimum?: number };
}

export interface Actuator {
  point: number;
  head: number;
  yaw: number;
  aim: number;
}

type Source = Entity<ActionSpec>;
export const actionClock = new ComponentData(({ game, point }) => ({
  phase: 0, ready: 0, cooldown: intervalTicks(game.attribute(point, 'Cooldown') ?? 0), spent: false,
}));

interface Scan { tick: number; target?: number; center?: { x: number; z: number } }
const scans = new ComponentData<Scan>(() => ({ tick: -1 }));

export function actuator(entity: Source, yaw: number, phase: number): Actuator {
  const { game, point, instance, plan: { data } } = entity;
  const clock = game.entities.column(actionClock).get(point);
  if (clock) clock.phase = phase % clock.cooldown;
  return { point, head: data.head ? instance.part(data.head) : point, yaw, aim: yaw };
}

/** 感知只保存本步的锚点编号。使用时从存活表取回，不能持有已移除的目标。 */
export function selected<T>(entity: Source, targets: ReadonlyMap<number, T>): T | undefined {
  const { tick, target } = entity.get(scans);
  if (tick === entity.game.view.tick && target !== undefined) return targets.get(target);
}

export function centroid(entity: Source) {
  const { tick, center } = entity.get(scans);
  return tick === entity.game.view.tick ? center : undefined;
}

export function commit(entity: Source): void {
  const clock = entity.get(actionClock);
  clock.ready = entity.game.view.tick + clock.cooldown;
}

export function origin(entity: Source, device: Actuator, head = false) {
  const pos = entity.game.query.position(head ? device.head : device.point);
  if (head) pos.y += entity.plan.data.sense?.offset ?? 0;
  return pos;
}

function range(entity: Source) { return entity.game.attribute(entity.point, 'TriggerRadius')!; }

function* nearby<T extends Mobile>(entity: Source, targets: ReadonlyMap<number, T>, height: number, point = entity.point) {
  if (!targets.size) return;
  if (!entity.game.view.pointAlive[point]) { yield* targets.values(); return; }
  for (const id of entity.game.query.nearby(point, Math.hypot(range(entity), height))) {
    const item = targets.get(id);
    if (item) yield item;
  }
}

type Task<C, D extends ActionSpec, S extends Actuator> = NonNullable<Component<C, D, S>['update']>;

/** 检查每个动作前的计时，前一动作成功后同一实体后续动作可立即看到冷却变化。 */
export function action<C, D extends ActionSpec, S extends Actuator>(perform: Task<C, D, S>,
  options: Pick<Component<C, D, S>, 'requires' | 'columns' | 'validate'> & { attributes?: string[] } = {}): Component<C, D, S> {
  function update(world: C, entity: Entity<D>, state: S, tick: number) {
    const { cadence } = entity.plan.data, clock = entity.get(actionClock);
    if (clock.spent || tick < clock.ready) return;
    if (cadence === 'rule' && tick % PHYSICS_STEPS_PER_RULE_STEP) return;
    if (cadence === 'pulse' && !isDue(tick, clock.cooldown, clock.phase)) return;
    perform(world, entity, state, tick);
  }
  return {
    requires: options.requires, columns: [actionClock, ...(options.columns ?? [])],
    validate(plan) {
      const { data, project } = plan;
      if (data.head) project.part(data.prefab, data.head);
      for (const attr of ['TriggerRadius', ...(options.attributes ?? [])]) {
        if (plan.initialValue(attr) == null) throw new Error('缺少属性 ' + attr);
      }
      options.validate?.(plan);
    },
    update, replay: update,
  };
}

export interface Targets<T extends Mobile> {
  targets: ReadonlyMap<number, T>;
  airborne(target: T): boolean;
  large(target: T): boolean;
}

/** 三种选择器供后续动作组合。目标是本次扫描的结果，跨步时重新选择。 */
export function sensors<T extends Mobile, D extends ActionSpec, S extends Actuator>() {
  function sensor(fn: (world: Targets<T>, entity: Entity<D>, device: S, scan: Scan) => void, attributes?: string[]) {
    return action<Targets<T>, D, S>((world, entity, device, tick) => {
      const scan = entity.get(scans);
      if (scan.tick !== tick) {
        scan.target = scan.center = undefined;
        scan.tick = tick;
      }
      fn(world, entity, device, scan);
    }, {
      columns: [scans], attributes,
      validate({ data }) {
        if (!data.sense || !(data.sense.height > 0)) throw new Error('缺少 sense.height');
      },
    });
  }
  return {
    nearest: sensor((world, e, d, scan) => {
      const { x, y, z } = origin(e, d, true), sense = e.plan.data.sense!;
      let best = range(e);
      scan.target = undefined;
      for (const f of nearby(e, world.targets, sense.height + Math.abs(sense.offset ?? 0), d.head)) {
        if ((sense.ground && world.airborne(f)) || Math.abs(f.pose.y - y) > sense.height) continue;
        const distance = Math.hypot(f.pose.x - x, f.pose.z - z);
        if (distance < best) { best = distance; scan.target = f.core; }
      }
    }),
    cluster: sensor((world, e, d, scan) => {
      const { x, y, z } = origin(e, d, true), sense = e.plan.data.sense!;
      const candidates: T[] = [];
      for (const f of world.targets.values()) if (!sense.ground || !world.airborne(f)) candidates.push(f);
      scan.target = undefined;
      let best = 0;
      for (const f of candidates) {
        const dist = Math.hypot(f.pose.x - x, f.pose.z - z);
        if (dist < (sense.minimum ?? 0) || dist > range(e) || f.pose.y < y - sense.height) continue;
        // 范围外的邻居也参与密度计算，相同时保持生成顺序。
        let n = 0;
        for (const g of candidates) if (Math.hypot(g.pose.x - f.pose.x, g.pose.z - f.pose.z) < 2) n++;
        if (n > best) { best = n; scan.target = f.core; }
      }
    }),
    crowd: sensor((world, e, d, scan) => {
      const { x, y, z } = origin(e, d), sense = e.plan.data.sense!, radius = range(e);
      let n = 0, cx = 0, cz = 0, vx = 0, vz = 0, big: T | undefined;
      for (const f of nearby(e, world.targets, sense.height)) {
        if (Math.abs(f.pose.y - y) > sense.height || (sense.ground && world.airborne(f))) continue;
        const dist = Math.hypot(f.pose.x - x, f.pose.z - z);
        if (!sense.exclusive && dist > radius) continue;
        if (dist < (sense.large ?? 0) && world.large(f)) big = f;
        if (dist < radius || !sense.exclusive) { n++; cx += f.pose.x; cz += f.pose.z; vx += f.pose.vx; vz += f.pose.vz; }
      }
      const count = e.game.attribute(e.point, 'TriggerCount')!;
      scan.center = big ? { x: big.pose.x + big.pose.vx, z: big.pose.z + big.pose.vz }
        : n >= count && n ? { x: cx / n + vx / n, z: cz / n + vz / n } : undefined;
    }, ['TriggerCount']),
  };
}

/** 朝向场使用局部纵深和半宽；范围与可视化使用同一截面函数。 */
export function pushCone<D extends ActionSpec>(e: Entity<D>, d: Actuator, width: (data: D, distance: number) => number) {
  const { game } = e, v = game.view, t = v.transforms;
  const { x, y, z } = origin(e, d, !!v.pointAlive[d.head]);
  const dx = Math.sin(d.yaw), dz = Math.cos(d.yaw), radius = range(e);
  const self = v.pointObject[d.point];
  for (const o of game.dynamicObjects) {
    if (o === self) continue;
    const i = o * v.transformStride, rx = t[i]! - x, ry = t[i + 1]! - y, rz = t[i + 2]! - z;
    const along = rx * dx + rz * dz;
    if (along < 0.1 || along > radius || ry < -2.5 || ry > 3.5 || Math.abs(rx * dz - rz * dx) > width(e.plan.data, along)) continue;
    const m = v.objectMass(o);
    const k = 8 * (1 - (along / radius) * 0.45) / Math.max(1, Math.sqrt(m * 1.2));
    game.impulse(o, m * dx * k, m * k * 0.32, m * dz * k);
  }
  return { x, y, z, radius, dx, dz };
}

/** 水平吸引，目标已接近中心时跳过。 */
export function attract(e: Source, d: Actuator, targets: ReadonlyMap<number, Mobile>) {
  const { x, y, z } = origin(e, d), radius = range(e);
  let moved = false;
  for (const f of nearby(e, targets, 3.5)) {
    if (Math.abs(f.pose.y - y) > 3.5) continue;
    const rx = x - f.pose.x, rz = z - f.pose.z, dist = Math.hypot(rx, rz);
    if (dist > radius || dist < 0.9) continue;
    const s = (0.75 * (2.2 + dist * 0.9)) / dist;
    e.game.changeVelocity(f.pose.object, rx * s - f.pose.vx * 0.5, 2.6 - f.pose.vy * 0.5, rz * s - f.pose.vz * 0.5);
    moved = true;
  }
  return moved ? { x, y, z, radius } : undefined;
}

/** 使地面移动体沿指定方向弹起，并推迟其下一次主动跳跃。 */
export function bounce<T extends Mobile>(e: Source, d: Actuator, world: Targets<T>, tick: number) {
  const { x, y, z } = origin(e, d), dx = Math.sin(d.yaw), dz = Math.cos(d.yaw);
  let moved = false;
  for (const f of nearby(e, world.targets, 1.8)) {
    if (world.airborne(f) || f.pose.y < y - 0.3 || f.pose.y > y + 1.8 || Math.hypot(f.pose.x - x, f.pose.z - z) > range(e)) continue;
    const m = e.game.view.objectMass(f.pose.object), k = Math.min(1, 2 / Math.sqrt(Math.max(0.25, m)));
    e.game.impulse(f.pose.object, m * (dx * 5.5 * k - f.pose.vx), m * (9 * k - f.pose.vy), m * (dz * 5.5 * k - f.pose.vz));
    f.pose.lastHop = tick + 30;
    moved = true;
  }
  return moved ? { x, y, z, dx, dz } : undefined;
}
