import { intervalTicks, isDue, PHYSICS_STEPS_PER_RULE_STEP, type Component, type Entity, type EntityDefinition } from '@ningine/game';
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
  phase: number;
  ready: number;
  cooldown: number;
  spent: boolean;
  target?: Mobile | null;
  center?: { x: number; z: number } | null;
}

export function actuator<D extends ActionSpec>({ game, plan: { data }, point, instance }: Entity<D>, yaw: number, phase: number): Actuator {
  const head = data.head ? instance.part(data.head) : point;
  const cooldown = intervalTicks(game.attribute(point, 'Cooldown') ?? 0);
  return { point, head, yaw, aim: yaw, phase: phase % cooldown, ready: 0, cooldown, spent: false };
}

/** 计时和空间筛选共用同一个锚点。只有成功触发的动作才需要调用 commit。 */
export class Action<D extends ActionSpec, S extends Actuator> {
  private readonly pos = [0, 0, 0];
  constructor(readonly entity: Entity<D>, readonly state: S) {}
  get game() { return this.entity.game; }
  get data() { return this.entity.plan.data; }
  get range() { return this.game.attribute(this.state.point, 'TriggerRadius')!; }
  commit(): void { this.state.ready = this.game.view.tick + this.state.cooldown; }

  origin(head = false) {
    const { point, head: tip } = this.state;
    this.game.view.pointPosition(head ? tip : point, this.pos);
    return { x: this.pos[0]!, y: this.pos[1]! + (head ? this.data.sense?.offset ?? 0 : 0), z: this.pos[2]! };
  }

  *nearby<T extends Mobile>(targets: ReadonlyMap<number, T>, height: number, point = this.state.point) {
    if (!targets.size) return;
    if (!this.game.view.pointAlive[point]) { yield* targets.values(); return; }
    for (const id of this.game.query.nearby(point, Math.hypot(this.range, height))) {
      const item = targets.get(id);
      if (item) yield item;
    }
  }
}

type Task<C, D extends ActionSpec, S extends Actuator> = (world: C, action: Action<D, S>, tick: number) => void;

/** 连续、固定相位或规律步扫描。回放只重建展示所需状态，Game 屏蔽写入。 */
export function action<C, D extends ActionSpec, S extends Actuator>(perform: Task<C, D, S>,
  requires: readonly string[] = [], attributes: readonly string[] = [],
  validate?: Component<C, D, S>['validate']): Component<C, D, S> {
  function update(world: C, entity: Entity<D>, state: S, tick: number) {
    const { cadence } = entity.plan.data;
    if (state.spent || tick < state.ready) return;
    if (cadence === 'rule' && tick % PHYSICS_STEPS_PER_RULE_STEP) return;
    if (cadence === 'pulse' && !isDue(tick, state.cooldown, state.phase)) return;
    perform(world, new Action(entity, state), tick);
  }
  return {
    requires,
    validate(plan) {
      const { data, project } = plan;
      if (data.head) project.part(data.prefab, data.head);
      for (const attr of ['TriggerRadius', ...attributes]) {
        if (plan.initialValue(attr) == null) throw new Error('缺少属性 ' + attr);
      }
      validate?.(plan);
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
  const sensor = (fn: Task<Targets<T>, D, S>, attrs?: string[]): Component<Targets<T>, D, S> => {
    return action(fn, [], attrs, ({ data }) => {
      if (!data.sense || !(data.sense.height > 0)) throw new Error('缺少 sense.height');
    });
  };
  return {
    nearest: sensor((world, a) => {
      const d = a.state, { x, y, z } = a.origin(true), sense = a.data.sense!;
      let best = a.range;
      d.target = null;
      for (const f of a.nearby(world.targets, sense.height + Math.abs(sense.offset ?? 0), d.head)) {
        if ((sense.ground && world.airborne(f)) || Math.abs(f.pose.y - y) > sense.height) continue;
        const distance = Math.hypot(f.pose.x - x, f.pose.z - z);
        if (distance < best) { best = distance; d.target = f; }
      }
    }),
    cluster: sensor((world, a) => {
      const { x, y, z } = a.origin(true), sense = a.data.sense!;
      const candidates = [...world.targets.values()].filter(f => !sense.ground || !world.airborne(f));
      a.state.target = null;
      let best = 0;
      for (const f of candidates) {
        const dist = Math.hypot(f.pose.x - x, f.pose.z - z);
        if (dist < (sense.minimum ?? 0) || dist > a.range || f.pose.y < y - sense.height) continue;
        // 范围外的邻居也参与密度计算，相同时保持生成顺序。
        let n = 0;
        for (const g of candidates) if (Math.hypot(g.pose.x - f.pose.x, g.pose.z - f.pose.z) < 2) n++;
        if (n > best) { best = n; a.state.target = f; }
      }
    }),
    crowd: sensor((world, a) => {
      const { x, y, z } = a.origin(), sense = a.data.sense!, radius = a.range;
      let n = 0, cx = 0, cz = 0, vx = 0, vz = 0, big: T | undefined;
      for (const f of a.nearby(world.targets, sense.height)) {
        if (Math.abs(f.pose.y - y) > sense.height || (sense.ground && world.airborne(f))) continue;
        const dist = Math.hypot(f.pose.x - x, f.pose.z - z);
        if (!sense.exclusive && dist > radius) continue;
        if (dist < (sense.large ?? 0) && world.large(f)) big = f;
        if (dist < radius || !sense.exclusive) { n++; cx += f.pose.x; cz += f.pose.z; vx += f.pose.vx; vz += f.pose.vz; }
      }
      const count = a.game.attribute(a.state.point, 'TriggerCount')!;
      a.state.center = big ? { x: big.pose.x + big.pose.vx, z: big.pose.z + big.pose.vz }
        : n >= count && n ? { x: cx / n + vx / n, z: cz / n + vz / n } : null;
    }, ['TriggerCount']),
  };
}

/** 朝向场使用局部纵深和半宽；范围与可视化使用同一截面函数。 */
export function pushCone<D extends ActionSpec, S extends Actuator>(a: Action<D, S>, width: (distance: number) => number) {
  const { game, state: d } = a, v = game.view, t = v.transforms;
  const { x, y, z } = a.origin(!!v.pointAlive[d.head]);
  const dx = Math.sin(d.yaw), dz = Math.cos(d.yaw), radius = a.range;
  const self = v.pointObject[d.point];
  for (const o of game.dynamicObjects) {
    if (o === self) continue;
    const i = o * v.transformStride, rx = t[i]! - x, ry = t[i + 1]! - y, rz = t[i + 2]! - z;
    const along = rx * dx + rz * dz;
    if (along < 0.1 || along > radius || ry < -2.5 || ry > 3.5 || Math.abs(rx * dz - rz * dx) > width(along)) continue;
    const m = v.objectMass(o);
    const k = 8 * (1 - (along / radius) * 0.45) / Math.max(1, Math.sqrt(m * 1.2));
    game.impulse(o, m * dx * k, m * k * 0.32, m * dz * k);
  }
  return { x, y, z, radius, dx, dz };
}

/** 水平吸引，目标已接近中心时跳过。 */
export function attract<D extends ActionSpec, S extends Actuator>(a: Action<D, S>, targets: ReadonlyMap<number, Mobile>) {
  const { x, y, z } = a.origin(), radius = a.range;
  let moved = false;
  for (const f of a.nearby(targets, 3.5)) {
    if (Math.abs(f.pose.y - y) > 3.5) continue;
    const rx = x - f.pose.x, rz = z - f.pose.z, dist = Math.hypot(rx, rz);
    if (dist > radius || dist < 0.9) continue;
    const s = (0.75 * (2.2 + dist * 0.9)) / dist;
    a.game.changeVelocity(f.pose.object, rx * s - f.pose.vx * 0.5, 2.6 - f.pose.vy * 0.5, rz * s - f.pose.vz * 0.5);
    moved = true;
  }
  return moved ? { x, y, z, radius } : undefined;
}

/** 使地面移动体沿指定方向弹起，并推迟其下一次主动跳跃。 */
export function bounce<T extends Mobile, D extends ActionSpec, S extends Actuator>(a: Action<D, S>, world: Targets<T>, tick: number) {
  const { x, y, z } = a.origin(), dx = Math.sin(a.state.yaw), dz = Math.cos(a.state.yaw);
  let moved = false;
  for (const f of a.nearby(world.targets, 1.8)) {
    if (world.airborne(f) || f.pose.y < y - 0.3 || f.pose.y > y + 1.8 || Math.hypot(f.pose.x - x, f.pose.z - z) > a.range) continue;
    const m = a.game.view.objectMass(f.pose.object), k = Math.min(1, 2 / Math.sqrt(Math.max(0.25, m)));
    a.game.impulse(f.pose.object, m * (dx * 5.5 * k - f.pose.vx), m * (9 * k - f.pose.vy), m * (dz * 5.5 * k - f.pose.vz));
    f.pose.lastHop = tick + 30;
    moved = true;
  }
  return moved ? { x, y, z, dx, dz } : undefined;
}
