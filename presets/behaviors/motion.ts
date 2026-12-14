import { ComponentData, GRAVITY_Y, PHYSICS_HZ, intervalTicks, isDue, type Component, type EntityDefinition, type Game, type Rng } from '@ningine/game';

const G = -GRAVITY_Y;
type Position = { x: number; y: number; z: number };
export type Gait = 'hop' | 'roll' | 'fly';

/** 只依赖路线查询和目标位置，关卡决定代价、落脚点策略及巡航高度。 */
export interface Pursuit {
  driver: Game;
  rng: Rng;
  goal: Position;
  cruise: number;
  nav: {
    nodes: readonly Position[];
    goals: readonly number[];
    next: ArrayLike<number>;
    dist: ArrayLike<number>;
    locate(x: number, y: number, z: number, radius: number): number;
    landing(x: number, y: number, z: number, attempt: number): Position | undefined;
  };
}

export interface Mobile {
  core: number;
  radius: number;
  wings: readonly number[];
  pose: Motion;
}

/** 坐标和速度是步末快照，朝向、节拍与跳跃计时随实体保留。 */
export interface Motion extends Position {
  object: number;
  vx: number; vy: number; vz: number;
  yaw: number;
  speed: number;
  phase: number;
  lastHop: number;
}

export const motionData = new ComponentData<Motion>(({ game: { view } }, { object }) => {
  const i = object * view.transformStride, t = view.transforms;
  return {
    object, x: t[i]!, y: t[i + 1]!, z: t[i + 2]!, vx: 0, vy: 0, vz: 0,
    lastHop: view.tick, phase: 0, yaw: 0, speed: 1,
  };
});

interface Progress { node: number; best: number; bestTick: number; kickTick?: number }
export const progress = new ComponentData<Progress>(({ game }) => ({
  node: -1, best: Infinity, bestTick: game.view.tick,
}));

type Travel = EntityDefinition & { speed: number; altitude?: number };
type Step = Component<Pursuit, Travel, Mobile>;

const motion: Step = {
  columns: [motionData],
  sync({ driver }, _, { core, pose: foe }) {
    driver.query.motion(core, foe);
    const sp = Math.hypot(foe.vx, foe.vz);
    if (sp > 0.25) {
      const target = Math.atan2(foe.vx, foe.vz);
      let d = target - foe.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      foe.yaw += d * Math.min(1, sp * 0.08);
    }
  },
};

const recover: Step = {
  requires: ['motion'], columns: [progress],
  update(world, entity, foe, tick) {
    const path = entity.get(progress);
    if (foe.pose.speed <= 0.02) { path.bestTick = tick; return; }
    if (tick - path.bestTick > 10 * PHYSICS_HZ && Math.abs(foe.pose.vy) < 0.5 &&
        tick - (path.kickTick ?? -999) > 2 * PHYSICS_HZ) relocate(world, foe, path, tick);
  },
};

function relocate(world: Pursuit, foe: Mobile, path: Progress, tick: number): void {
  const { pose } = foe;
  const { nav } = world;
  const r = foe.radius;
  const h = world.goal;
  const nearHeart = Math.hypot(pose.x - h.x, pose.z - h.z) < 2.5;
  const attempt = Math.floor((tick - path.bestTick) / (2 * PHYSICS_HZ));
  const target = nearHeart ? { x: h.x - 0.5, y: h.y, z: h.z - 0.5 }
    : nav.landing(pose.x, pose.y - r, pose.z, attempt);
  if (!target) return;
  const dx = target.x + 0.5 - pose.x, dz = target.z + 0.5 - pose.z;
  const dy = target.y + r - pose.y;
  // 按目标高差计算滞空时间，沿抛物线返回路线，途中仍受碰撞与状态效果影响。
  const lift = Math.max(0, dy) + (nearHeart ? 0.85 : 1.4 + (attempt % 4) * 0.8);
  const vy = Math.sqrt(2 * G * lift);
  const time = (vy + Math.sqrt(2 * G * (lift - dy))) / G;
  world.driver.changeVelocity(pose.object, dx / time - pose.vx, vy - pose.vy, dz / time - pose.vz);
  path.kickTick = pose.lastHop = tick;
}

function move(gait: Gait): Step {
  return {
    requires: ['motion'], columns: [progress],
    validate(plan) {
      for (const attr of gait === 'fly' ? ['MoveInterval'] : ['MoveInterval', 'JumpHeight']) {
        if (plan.initialValue(attr) == null) throw new Error('缺少属性 ' + attr);
      }
    },
    update(world, entity, foe, tick) {
      const path = entity.get(progress), { data } = entity.plan;
      const { driver } = world;
      if (foe.pose.speed <= 0.02 || path.kickTick === tick) return;
      const period = intervalTicks(driver.attribute(foe.core, 'MoveInterval')!);
      if (gait === 'fly') {
        if (!isDue(tick, period, foe.pose.phase)) return;
        for (const wing of foe.wings) if (!driver.view.pointAlive[wing]) return;
        fly(world, foe, path, data, tick, period / PHYSICS_HZ);
      } else if (tick - foe.pose.lastHop >= period) ground(world, foe, path, data, gait, tick);
    },
  };
}

function ground(world: Pursuit, foe: Mobile, path: Progress, info: Travel, gait: Gait, tick: number): void {
  const { pose } = foe;
  // 是否着地：身体正下方的射线
  const r = foe.radius;
  const hit = { body: -1, distance: 0 };
  const down = world.driver.view.raycast(pose.x, pose.y - r * 0.98 - 0.02, pose.z, 0, -1, 0, 1.5, hit);
  const gap = down ? hit.distance : 99;
  if (gap >= 0.16 || Math.abs(pose.vy) >= 1.2) return;
  pose.lastHop = tick + Math.floor(world.rng.next() * 4);
  const node = world.nav.locate(pose.x, pose.y, pose.z, r);
  path.node = node;
  let tx: number, ty: number, tz: number;
  const h = world.goal;
  if (node >= 0 && world.nav.next[node]! >= 0) {
    const target = world.nav.nodes[world.nav.next[node]!]!;
    tx = target.x + 0.5; ty = target.y; tz = target.z + 0.5;
    const dist = world.nav.dist[node]!;
    if (dist < path.best - 0.5) { path.best = dist; path.bestTick = tick; }
  } else if (node >= 0 && world.nav.goals.includes(node)) {
    tx = h.x; ty = h.y; tz = h.z;
    const remaining = Math.hypot(h.x - pose.x, h.z - pose.z);
    if (remaining < path.best - 0.2) { path.best = remaining; path.bestTick = tick; }
  } else {
    // 没有路：径直扑向心核
    tx = h.x; ty = h.y; tz = h.z;
  }
  let dx = tx - pose.x, dz = tz - pose.z;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len; dz /= len;
  // 停滞时交替向两侧跳脱，保留实体与生命值。
  const stuck = tick - path.bestTick > 4 * PHYSICS_HZ && tick - (path.kickTick ?? -999) > 2 * PHYSICS_HZ;
  if (stuck) {
    path.kickTick = tick;
    const side = Math.floor((tick - path.bestTick) / (2 * PHYSICS_HZ)) % 2 ? 1 : -1;
    [dx, dz] = [0.8 * dx - side * 0.6 * dz, 0.8 * dz + side * 0.6 * dx];
  }
  const vH = info.speed * Math.min(2, pose.speed) * (stuck ? 1.3 : 1);
  const ground = pose.y - r - gap;
  const climb = Math.max(0, ty - ground);
  const lift = gait === 'roll' && climb < 0.2 && !stuck ? 0 : world.driver.attribute(foe.core, 'JumpHeight')! + climb + (stuck ? 0.6 : 0);
  const vy = lift > 0 ? Math.sqrt(2 * G * lift) : 0;
  if (gait === 'roll') {
    const m = world.driver.view.objectMass(pose.object), k = 0.45;
    world.driver.impulse(pose.object, m * (dx * vH - pose.vx) * k, m * Math.max(0, vy - pose.vy), m * (dz * vH - pose.vz) * k);
  } else {
    world.driver.changeVelocity(pose.object, dx * vH - pose.vx, vy - pose.vy, dz * vH - pose.vz);
  }
}

function fly(world: Pursuit, foe: Mobile, path: Progress, info: Travel, tick: number, dt: number): void {
  const { pose } = foe;
  const h = world.goal;
  let dx = h.x - pose.x, dz = h.z - pose.z;
  const flat = Math.hypot(dx, dz) || 1;
  if (flat < path.best - 0.5) { path.best = flat; path.bestTick = tick; }
  dx /= flat; dz /= flat;
  const alt = flat > 3.5 ? Math.max(world.cruise, h.y + (info.altitude ?? 3)) : h.y + 1.2;
  const vH = info.speed * Math.min(2, pose.speed);
  const bob = Math.sin((tick + pose.phase * 13) * 0.09) * 0.6;
  const vyDes = Math.max(-2.5, Math.min(2.5, (alt - pose.y) * 1.4 + bob));
  const m = world.driver.view.objectMass(pose.object);
  const k = 0.5;
  world.driver.impulse(pose.object,
    m * (dx * vH - pose.vx) * k,
    m * ((vyDes - pose.vy) * k + G * dt),
    m * (dz * vH - pose.vz) * k);
}

export const pursuit = { motion, recover, hop: move('hop'), roll: move('roll'), fly: move('fly') };
