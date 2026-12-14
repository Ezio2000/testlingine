// 物理：整个项目里唯一接触 Rapier 的模块。
// 对外只暴露数字和数组，Rapier 的类型和对象不出这个文件。
//
// wasm 的加载方式：构建时 esbuild 插件把包里的 rapier_wasm3d.js 替换成
// `export * from "./rapier_wasm3d_bg.js";`（原文件会直接 import .wasm，
// 只有部分打包器支持）。实例化由平台层提供的函数完成，再通过参数注入到这里，
// 所以 sim 不依赖任何平台。

import * as RAPIER from '@dimforge/rapier3d-deterministic';
import * as bg from '@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js';
import type { ShapeDesc } from './sceneTypes';
import { GRAVITY_Y, PHYSICS_DT } from './constants';
import { hashFloat32, hashInt } from './hash';

/** 平台需要提供的 wasm 文件名（构建脚本会把它复制到产物目录） */
export const RAPIER_WASM_FILE = 'rapier_wasm3d_bg.wasm';

export type WasmImports = Record<string, Record<string, unknown>>;
/** 用给定的 imports 实例化 Rapier 的 wasm，返回实例的 exports。 */
export type WasmInstantiate = (imports: WasmImports) => Promise<Record<string, unknown>>;

let ready = false;

/** 加载 Rapier。整个程序只需调用一次，之后才能 createPhysics。 */
export async function initPhysics(instantiate: WasmInstantiate): Promise<void> {
  if (ready) return;
  const exports = await instantiate({
    './rapier_wasm3d_bg.js': bg as unknown as Record<string, unknown>,
  });
  bg.__wbg_set_wasm(exports);
  ready = true;
}

/** Rapier 的版本号。版本一变物理结果就可能变，校验码要跟着更新。 */
export function physicsVersion(): string {
  return RAPIER.version();
}

/** 射线查询结果，由调用方提供对象来接收，避免每次分配。 */
export interface RayHit {
  /** 命中的刚体编号 */
  body: number;
  /** 命中点到射线起点的距离（方向向量长度的倍数） */
  distance: number;
}

/** 每个刚体的变换占 7 个数：位置 xyz + 旋转四元数 xyzw */
export const TRANSFORM_STRIDE = 7;

/** readMotion 写出的 9 个数：重心（世界坐标）xyz、线速度 xyz、角速度 xyz */
export const MOTION_STRIDE = 9;

/**
 * 一个刚体上可以挂多个碰撞形状，重量和重心由 Rapier 按这些形状算出来。
 * 刚体编号按创建顺序分配，不回收。形状编号由调用方指定（sim 用的是点编号）。
 */
export interface Physics {
  isFixed(id: number): boolean;
  mass(id: number): number;
  vector(id: number, field: 'worldCom' | 'linvel' | 'angvel', out: { [index: number]: number }): void;
  setVelocity(id: number, velocity: readonly number[]): void;
  /** 创建过的刚体总数（含已移除的）。刚体编号是 0..bodyCount-1。 */
  readonly bodyCount: number;
  /** 创建一个还没有形状的刚体，返回它的编号。 */
  addBody(
    position: readonly [number, number, number],
    rotation: readonly [number, number, number, number],
    fixed: boolean,
  ): number;
  /** 创建一个刚体，位置、朝向、是否固定都和 source 现在的一样；没有形状，速度为 0。 */
  addBodyLike(source: number): number;
  /** 移除刚体。它上面必须已经没有形状了。 */
  removeBody(body: number): void;

  /** 在刚体上加一个形状。position 和 rotation 是刚体局部坐标系里的。 */
  addShape(
    body: number,
    shape: number,
    geometry: ShapeDesc,
    position: readonly [number, number, number],
    rotation: readonly [number, number, number, number],
  ): void;
  /** 移除一个形状；压在它上面的东西会被唤醒。 */
  removeShape(shape: number): void;
  /** 把一个形状原样搬到另一个刚体上（局部位置和朝向不变）。 */
  moveShape(shape: number, toBody: number): void;

  /** 读出刚体现在的重心、线速度、角速度，写进 out（MOTION_STRIDE 个数）。 */
  readMotion(body: number, out: { [index: number]: number }): void;
  /**
   * 刚体的形状增删完之后调用：按现有形状重算重量和重心，再让它延续 motion 记下的那个运动——
   * 角速度照搬；线速度按新重心换算（刚体上不同位置的速度不同：v = v0 + ω × (新重心 − 旧重心)）。
   * Rapier 自己不做这个换算。固定的刚体什么也不做。
   */
  inheritMotion(body: number, motion: { readonly [index: number]: number }): void;

  /** 前进一个物理步（PHYSICS_DT） */
  step(): void;
  /** 每对接触中的形状只报告一次，小编号在前。 */
  contacts(visit: (a: number, b: number) => void): void;
  /** 写入新物体的初始变换，不扫描已有物体。 */
  writeTransform(id: number, out: Float32Array): void;
  /** 把所有还在的刚体的变换写进 out（每个刚体 TRANSFORM_STRIDE 个数，位置由编号决定） */
  readTransforms(out: Float32Array): void;
  /** 按刚体编号校验姿态、运动、固定和休眠标记。复用 readTransforms 写出的当前姿态。 */
  hashState(seed: number, transforms: Float32Array): number;
  /** 在世界坐标的 point 处施加冲量 */
  applyImpulseAtPoint(body: number, ix: number, iy: number, iz: number, px: number, py: number, pz: number): void;
  /** 只读查询：射线命中的最近刚体。没有命中返回 false。 */
  castRay(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    maxDistance: number,
    out: RayHit,
  ): boolean;
  free(): void;
}

interface ShapeRecord {
  collider: RAPIER.Collider;
  body: number;
  geometry: ShapeDesc;
  position: readonly [number, number, number];
  rotation: readonly [number, number, number, number];
}

export function createPhysics(): Physics {
  if (!ready) throw new Error('physics: 先调用 initPhysics()');

  const world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
  world.timestep = PHYSICS_DT;

  // 下标就是刚体编号；移除后对应位置变成 null，编号不回收
  const bodies: (RAPIER.RigidBody | null)[] = [];
  const fixed: boolean[] = [];
  /** 每个刚体上现有的形状数 */
  const shapeCounts: number[] = [];
  // 下标是形状编号；没有这个形状（还没创建或已移除）时是 undefined
  const shapes: (ShapeRecord | undefined)[] = [];
  const shapeOfCollider = new Map<number, number>();
  // 还在的刚体编号，升序。每步只遍历它，开销不随“历史上创建过多少”增长。
  let live: number[] = [];
  let liveDirty = false;

  // 复用的临时对象
  const vecA = { x: 0, y: 0, z: 0 };
  const vecB = { x: 0, y: 0, z: 0 };
  const quat = { x: 0, y: 0, z: 0, w: 1 };
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });

  function bodyAt(id: number): RAPIER.RigidBody {
    const body = bodies[id];
    if (body == null) throw new Error(`physics: 刚体 ${id} 不存在`);
    return body;
  }

  function shapeAt(id: number): ShapeRecord {
    const shape = shapes[id];
    if (shape === undefined) throw new Error(`physics: 形状 ${id} 不存在`);
    return shape;
  }

  function registerBody(body: RAPIER.RigidBody, isFixed: boolean): number {
    const id = bodies.length;
    bodies.push(body);
    fixed.push(isFixed);
    shapeCounts.push(0);
    live.push(id);
    return id;
  }

  function attach(body: number, shape: number, record: Omit<ShapeRecord, 'collider' | 'body'>): ShapeRecord {
    const g = record.geometry;
    const desc = (g.kind === 'box' ? RAPIER.ColliderDesc.cuboid(g.hx, g.hy, g.hz) : RAPIER.ColliderDesc.ball(g.radius))
      .setTranslation(record.position[0], record.position[1], record.position[2])
      .setRotation({ x: record.rotation[0], y: record.rotation[1], z: record.rotation[2], w: record.rotation[3] });
    const collider = world.createCollider(desc, bodyAt(body));
    shapeOfCollider.set(collider.handle, shape);
    shapeCounts[body]!++;
    return { ...record, collider, body };
  }

  function detach(record: ShapeRecord): void {
    shapeOfCollider.delete(record.collider.handle);
    shapeCounts[record.body]!--;
    world.removeCollider(record.collider, true);
  }

  function writeTransform(id: number, out: Float32Array): void {
    const body = bodies[id];
    if (body == null) return;
    const t = body.translation(vecA);
    const r = body.rotation(quat);
    const o = id * TRANSFORM_STRIDE;
    out[o] = t.x;
    out[o + 1] = t.y;
    out[o + 2] = t.z;
    out[o + 3] = r.x;
    out[o + 4] = r.y;
    out[o + 5] = r.z;
    out[o + 6] = r.w;
  }

  return {
    get bodyCount() {
      return bodies.length;
    },

    addBody(position, rotation, isFixed) {
      const desc = (isFixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
        .setTranslation(position[0], position[1], position[2])
        .setRotation({ x: rotation[0], y: rotation[1], z: rotation[2], w: rotation[3] });
      return registerBody(world.createRigidBody(desc), isFixed);
    },

    addBodyLike(source) {
      const from = bodyAt(source);
      const isFixed = fixed[source]!;
      const t = from.translation(vecA);
      const desc = (isFixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
        .setTranslation(t.x, t.y, t.z)
        .setRotation(from.rotation(quat));
      return registerBody(world.createRigidBody(desc), isFixed);
    },

    removeBody(id) {
      const body = bodyAt(id);
      if (shapeCounts[id] !== 0) throw new Error(`physics: 刚体 ${id} 上还有形状，不能移除`);
      world.removeRigidBody(body);
      bodies[id] = null;
      liveDirty = true;
    },

    addShape(body, shape, geometry, position, rotation) {
      if (shapes[shape] !== undefined) throw new Error(`physics: 形状 ${shape} 已经存在`);
      shapes[shape] = attach(body, shape, { geometry, position, rotation });
    },

    removeShape(shape) {
      detach(shapeAt(shape));
      shapes[shape] = undefined;
    },

    moveShape(shape, toBody) {
      const record = shapeAt(shape);
      detach(record);
      shapes[shape] = attach(toBody, shape, record);
    },

    isFixed(id) { return bodies[id] != null && fixed[id] === true; },
    mass(id) { return bodies[id]?.mass() ?? 0; },
    vector(id, field, out) {
      const value = bodies[id]?.[field](vecA);
      out[0] = value?.x ?? 0;
      out[1] = value?.y ?? 0;
      out[2] = value?.z ?? 0;
    },
    setVelocity(id, velocity) {
      if (fixed[id]) return;
      vecA.x = velocity[0]!;
      vecA.y = velocity[1]!;
      vecA.z = velocity[2]!;
      bodyAt(id).setLinvel(vecA, true);
    },

    readMotion(id, out) {
      const body = bodyAt(id);
      const c = body.worldCom(vecA);
      out[0] = c.x;
      out[1] = c.y;
      out[2] = c.z;
      const v = body.linvel(vecA);
      out[3] = v.x;
      out[4] = v.y;
      out[5] = v.z;
      const w = body.angvel(vecA);
      out[6] = w.x;
      out[7] = w.y;
      out[8] = w.z;
    },

    inheritMotion(id, motion) {
      const body = bodyAt(id);
      if (fixed[id]) return;
      body.recomputeMassPropertiesFromColliders();
      const c = body.worldCom(vecA);
      // 重心挪了多少
      const dx = c.x - motion[0]!;
      const dy = c.y - motion[1]!;
      const dz = c.z - motion[2]!;
      const wx = motion[6]!;
      const wy = motion[7]!;
      const wz = motion[8]!;
      // v = v0 + ω × d。只有加减乘，逐位确定。
      vecA.x = motion[3]! + (wy * dz - wz * dy);
      vecA.y = motion[4]! + (wz * dx - wx * dz);
      vecA.z = motion[5]! + (wx * dy - wy * dx);
      body.setLinvel(vecA, true);
      vecB.x = wx;
      vecB.y = wy;
      vecB.z = wz;
      body.setAngvel(vecB, true);
    },

    contacts(visit) {
      for (const a of shapeOfCollider.values()) {
        const first = shapeAt(a).collider;
        world.contactPairsWith(first, second => {
          const b = shapeOfCollider.get(second.handle);
          if (b === undefined || a >= b) return;
          // 窄相候选可能只有预测接触，要求至少一个接触点已到达表面。
          let hit = false;
          world.contactPair(first, second, manifold => {
            for (let i = 0; i < manifold.numContacts(); i++) {
              if (manifold.contactDist(i) <= 0) hit = true;
            }
          });
          if (hit) visit(a, b);
        });
      }
    },

    step() {
      world.step();
    },

    writeTransform,
    readTransforms(out) {
      if (liveDirty) {
        // filter 保持原有顺序，所以仍然是升序
        live = live.filter((id) => bodies[id] != null);
        liveDirty = false;
      }
      for (let i = 0; i < live.length; i++) writeTransform(live[i]!, out);
    },

    hashState(seed, transforms) {
      let h = hashFloat32(seed, transforms, bodies.length * TRANSFORM_STRIDE);
      const motion = new Float32Array(MOTION_STRIDE);
      for (const id of live) {
        const body = bodies[id];
        if (body == null) continue;
        this.readMotion(id, motion);
        h = hashFloat32(h, motion, MOTION_STRIDE);
        // 两个标记都不属于拆分时要继承的运动数据。
        h = hashInt(h, fixed[id] ? 1 : 0);
        h = hashInt(h, body.isSleeping() ? 1 : 0);
      }
      return h;
    },

    applyImpulseAtPoint(body, ix, iy, iz, px, py, pz) {
      const target = body >= 0 && body < bodies.length ? bodies[body] : null;
      if (target == null || fixed[body]) return;
      vecA.x = ix;
      vecA.y = iy;
      vecA.z = iz;
      vecB.x = px;
      vecB.y = py;
      vecB.z = pz;
      target.applyImpulseAtPoint(vecA, vecB, true);
    },

    castRay(ox, oy, oz, dx, dy, dz, maxDistance, out) {
      ray.origin.x = ox;
      ray.origin.y = oy;
      ray.origin.z = oz;
      ray.dir.x = dx;
      ray.dir.y = dy;
      ray.dir.z = dz;
      const hit = world.castRay(ray, maxDistance, true);
      if (hit === null) return false;
      const shape = shapeOfCollider.get(hit.collider.handle);
      if (shape === undefined) return false;
      out.body = shapeAt(shape).body;
      out.distance = hit.timeOfImpact;
      return true;
    },

    free() {
      world.free();
    },
  };
}
