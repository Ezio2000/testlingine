import { GRAVITY_Y, PHYSICS_HZ, intervalTicks, isDue, type Component, type EntityDefinition, type Game, type Rng } from '@ningine/game';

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

export interface Mobile extends Position {
  object: number;
  core: number;
  radius: number;
  wings: number[];
  vx: number; vy: number; vz: number;
  yaw: number;
  speed: number;
  phase: number;
  lastHop: number;
  node: number;
  best: number;
  bestTick: number;
  kickTick?: number;
}

type Travel = EntityDefinition & { speed: number; altitude?: number };
type Step = Component<Pursuit, Travel, Mobile>;

const motion: Step = {
  mount({ driver: { view: v } }, _, foe) {
    const pos = [0, 0, 0];
    return { sync() {
      foe.object = v.pointObject[foe.core]!;
      v.pointPosition(foe.core, pos);
      foe.x = pos[0]!; foe.y = pos[1]!; foe.z = pos[2]!;
      v.objectVelocity(foe.object, pos);
      foe.vx = pos[0]!; foe.vy = pos[1]!; foe.vz = pos[2]!;
      const sp = Math.hypot(foe.vx, foe.vz);
      if (sp > 0.25) {
        const target = Math.atan2(foe.vx, foe.vz);
        let d = target - foe.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        foe.yaw += d * Math.min(1, sp * 0.08);
      }
    } };
  },
};

const recover: Step = {
  requires: ['motion'],
  mount(world, _, foe) {
    return { update(tick) {
      if (foe.speed <= 0.02) { foe.bestTick = tick; return; }
      if (tick - foe.bestTick > 10 * PHYSICS_HZ && Math.abs(foe.vy) < 0.5 &&
          tick - (foe.kickTick ?? -999) > 2 * PHYSICS_HZ) relocate(world, foe, tick);
    } };
  },
};

function relocate(world: Pursuit, foe: Mobile, tick: number): void {
  const { nav } = world;
  const r = foe.radius;
  const h = world.goal;
  const nearHeart = Math.hypot(foe.x - h.x, foe.z - h.z) < 2.5;
  const attempt = Math.floor((tick - foe.bestTick) / (2 * PHYSICS_HZ));
  const target = nearHeart ? { x: h.x - 0.5, y: h.y, z: h.z - 0.5 }
    : nav.landing(foe.x, foe.y - r, foe.z, attempt);
  if (!target) return;
  const dx = target.x + 0.5 - foe.x, dz = target.z + 0.5 - foe.z;
  const dy = target.y + r - foe.y;
  // 按目标高差计算滞空时间，沿抛物线返回路线，途中仍受碰撞与状态效果影响。
  const lift = Math.max(0, dy) + (nearHeart ? 0.85 : 1.4 + (attempt % 4) * 0.8);
  const vy = Math.sqrt(2 * G * lift);
  const time = (vy + Math.sqrt(2 * G * (lift - dy))) / G;
  world.driver.changeVelocity(foe.object, dx / time - foe.vx, vy - foe.vy, dz / time - foe.vz);
  foe.kickTick = foe.lastHop = tick;
}

function move(gait: Gait): Step {
  return {
    requires: ['motion'],
    validate({ project, data, anchor }) {
      for (const attr of gait === 'fly' ? ['MoveInterval'] : ['MoveInterval', 'JumpHeight']) {
        if (project.initialValue(data.prefab, anchor, attr) == null) throw new Error('缺少属性 ' + attr);
      }
    },
    mount(world, { data }, foe) {
      const { driver } = world;
      return { update(tick) {
        if (foe.speed <= 0.02 || foe.kickTick === tick) return;
        const period = intervalTicks(driver.attribute(foe.core, 'MoveInterval')!);
        if (gait === 'fly') {
          if (isDue(tick, period, foe.phase) && foe.wings.every(w => driver.view.pointAlive[w] === 1)) {
            fly(world, foe, data, tick, period / PHYSICS_HZ);
          }
        } else if (tick - foe.lastHop >= period) ground(world, foe, data, gait, tick);
      } };
    },
  };
}

function ground(world: Pursuit, foe: Mobile, info: Travel, gait: Gait, tick: number): void {
  // 是否着地：身体正下方的射线
  const r = foe.radius;
  const hit = { body: -1, distance: 0 };
  const down = world.driver.view.raycast(foe.x, foe.y - r * 0.98 - 0.02, foe.z, 0, -1, 0, 1.5, hit);
  const gap = down ? hit.distance : 99;
  if (gap >= 0.16 || Math.abs(foe.vy) >= 1.2) return;
  foe.lastHop = tick + Math.floor(world.rng.next() * 4);
  const node = world.nav.locate(foe.x, foe.y, foe.z, r);
  foe.node = node;
  let tx: number, ty: number, tz: number;
  const h = world.goal;
  if (node >= 0 && world.nav.next[node]! >= 0) {
    const target = world.nav.nodes[world.nav.next[node]!]!;
    tx = target.x + 0.5; ty = target.y; tz = target.z + 0.5;
    const dist = world.nav.dist[node]!;
    if (dist < foe.best - 0.5) { foe.best = dist; foe.bestTick = tick; }
  } else if (node >= 0 && world.nav.goals.includes(node)) {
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
  const vH = info.speed * Math.min(2, foe.speed) * (stuck ? 1.3 : 1);
  const ground = foe.y - r - gap;
  const climb = Math.max(0, ty - ground);
  const lift = gait === 'roll' && climb < 0.2 && !stuck ? 0 : world.driver.attribute(foe.core, 'JumpHeight')! + climb + (stuck ? 0.6 : 0);
  const vy = lift > 0 ? Math.sqrt(2 * G * lift) : 0;
  if (gait === 'roll') {
    const m = world.driver.view.objectMass(foe.object), k = 0.45;
    world.driver.impulse(foe.object, m * (dx * vH - foe.vx) * k, m * Math.max(0, vy - foe.vy), m * (dz * vH - foe.vz) * k);
  } else {
    world.driver.changeVelocity(foe.object, dx * vH - foe.vx, vy - foe.vy, dz * vH - foe.vz);
  }
}

function fly(world: Pursuit, foe: Mobile, info: Travel, tick: number, dt: number): void {
  const h = world.goal;
  let dx = h.x - foe.x, dz = h.z - foe.z;
  const flat = Math.hypot(dx, dz) || 1;
  if (flat < foe.best - 0.5) { foe.best = flat; foe.bestTick = tick; }
  dx /= flat; dz /= flat;
  const alt = flat > 3.5 ? Math.max(world.cruise, h.y + (info.altitude ?? 3)) : h.y + 1.2;
  const vH = info.speed * Math.min(2, foe.speed);
  const bob = Math.sin((tick + foe.phase * 13) * 0.09) * 0.6;
  const vyDes = Math.max(-2.5, Math.min(2.5, (alt - foe.y) * 1.4 + bob));
  const m = world.driver.view.objectMass(foe.object);
  const k = 0.5;
  world.driver.impulse(foe.object,
    m * (dx * vH - foe.vx) * k,
    m * ((vyDes - foe.vy) * k + G * dt),
    m * (dz * vH - foe.vz) * k);
}

export const pursuit = { motion, recover, hop: move('hop'), roll: move('roll'), fly: move('fly') };
