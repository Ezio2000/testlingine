// 部位点存储。物体由若干个部位点组成：每个点是物体上的一块，自带形状、位置、朝向和材料，
// 同一物体的各个部位可以具有不同的材料和状态。
//
// 这里只有字段，没有任何变化规则。每个字段一个数组、下标是点编号，
// 这样遍历活跃点时内存连续，对手机友好。

import type { Binding, Definitions } from './definitions';
import type { Sim } from './world';
import type { ShapeDesc } from './sceneTypes';
import { HASH_SEED, hashFloat32, hashInts } from './hash';

export interface PointStore {
  /** 已有的点数。点编号是 0..count-1，按创建顺序分配，不回收。 */
  count: number;

  // ---- 创建后不变 ----
  /** 按创建顺序累计每个点的形状和局部变换，拆分时不变。 */
  geometryHash: number;
  /** 形状 */
  shape: ShapeDesc[];
  /** 形状中心在所属物体局部坐标系里的位置 */
  localX: Float32Array;
  localY: Float32Array;
  localZ: Float32Array;
  /** 形状在所属物体局部坐标系里的朝向（四元数） */
  localQx: Float32Array;
  localQy: Float32Array;
  localQz: Float32Array;
  localQw: Float32Array;

  // ---- 状态 ----
  /** 所属物体编号。物体拆开时，分出去的点会改到新物体名下（局部位置和朝向不变）。 */
  object: Int32Array;
  /** 点是否还在（0 / 1）。被移除后变成 0，编号不回收。 */
  alive: Uint8Array;
  /** 材料编号（定义表下标）。规律可以改，例如草烧成焦土。 */
  material: Uint32Array;
  attributes: Float32Array[];
  tags: Uint32Array[];
  present: Uint32Array[];
  effective: Float32Array[];
}

export function createPointStore(definitions: Definitions, capacity = 256): PointStore {
  return {
    count: 0, geometryHash: HASH_SEED, shape: [],
    localX: new Float32Array(capacity),
    localY: new Float32Array(capacity),
    localZ: new Float32Array(capacity),
    localQx: new Float32Array(capacity),
    localQy: new Float32Array(capacity),
    localQz: new Float32Array(capacity),
    localQw: new Float32Array(capacity),
    object: new Int32Array(capacity),
    alive: new Uint8Array(capacity),
    material: new Uint32Array(capacity),
    attributes: definitions.attributes.map(() => new Float32Array(capacity)),
    tags: Array.from({ length: (definitions.tags.length + 31) >>> 5 }, () => new Uint32Array(capacity)),
    present: Array.from({ length: (definitions.attributes.length + 31) >>> 5 }, () => new Uint32Array(capacity)),
    effective: definitions.attributes.map(() => new Float32Array(capacity)),
  };
}

export function initializePoint(store: PointStore, id: number, binding: Binding): void {
  for (const word of store.present) word[id] = 0;
  for (let i = 0; i < store.attributes.length; i++) {
    const value = binding.values[i];
    if (value != null) store.present[i >>> 5]![id]! |= 1 << (i & 31);
    store.attributes[i]![id] = store.effective[i]![id] = value ?? 0;
  }
  for (const word of store.tags) word[id] = 0;
  for (const tag of binding.tags) store.tags[tag >>> 5]![id]! |= 1 << (tag & 31);
}

function grown<T extends Int32Array | Uint32Array | Uint8Array | Float32Array>(old: T, capacity: number): T {
  const next = new (old.constructor as new (n: number) => T)(capacity);
  next.set(old);
  return next;
}

function grow(store: PointStore): void {
  const capacity = store.object.length * 2;
  for (const key of ['localX', 'localY', 'localZ', 'localQx', 'localQy', 'localQz', 'localQw'] as const) {
    store[key] = grown(store[key], capacity);
  }
  store.object = grown(store.object, capacity);
  store.alive = grown(store.alive, capacity);
  store.material = grown(store.material, capacity);
  store.attributes = store.attributes.map(column => grown(column, capacity));
  store.present = store.present.map(column => grown(column, capacity));
  store.effective = store.effective.map(column => grown(column, capacity));
  store.tags = store.tags.map(column => grown(column, capacity));
}

export function addPoint(
  store: PointStore,
  object: number,
  shape: ShapeDesc,
  material: number,
  position: readonly [number, number, number],
  rotation: readonly [number, number, number, number],
): number {
  if (store.count === store.object.length) grow(store);
  const id = store.count++;
  store.shape.push(shape);
  store.localX[id] = position[0];
  store.localY[id] = position[1];
  store.localZ[id] = position[2];
  store.localQx[id] = rotation[0];
  store.localQy[id] = rotation[1];
  store.localQz[id] = rotation[2];
  store.localQw[id] = rotation[3];
  store.object[id] = object;
  store.alive[id] = 1;
  store.material[id] = material;
  // 形状类型也编码进去。精度与碰撞形状、局部变换的存储一致。
  const geometry = shape.kind === 'box'
    ? Float32Array.of(...position, ...rotation, 0, shape.hx, shape.hy, shape.hz)
    : Float32Array.of(...position, ...rotation, 1, shape.radius);
  store.geometryHash = hashFloat32(store.geometryHash, geometry, geometry.length);
  return id;
}

/** 校验所有创建过的点，包括已移除的点。 */
export function hashPoints(h: number, store: PointStore): number {
  const n = store.count;
  h = hashInts(h, [n, store.geometryHash], 2);
  h = hashInts(h, store.alive, n);
  h = hashInts(h, store.object, n);
  h = hashInts(h, store.material, n);
  for (const column of store.attributes) h = hashFloat32(h, column, n);
  for (const column of store.tags) h = hashInts(h, column, n);
  for (const column of store.present) h = hashInts(h, column, n);
  for (const column of store.effective) h = hashFloat32(h, column, n);
  return h;
}

export function rememberValue(sim: Sim, point: number, id: number): void {
  if (!sim.changes) return;
  const key = point * sim.points.attributes.length + id;
  if (!sim.changes.before.has(key)) sim.changes.before.set(key, sim.ruleContext.attribute(point, id));
}
