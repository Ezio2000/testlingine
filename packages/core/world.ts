// Sim：把物理、部位点、活跃列表、空间查询、事件、规律、命令组装在一起。
//
// 每个物理步（stepSim）的固定顺序：
//   物理阶段（stepPhysics）
//     1. 按入队顺序执行输入命令，并记进命令日志
//     2. 物理前进一步
//     3. 刷新变换数组，tick + 1
//   规律阶段（stepRules，每 PHYSICS_STEPS_PER_RULE_STEP 步一次）
//     4. 整理活跃列表，按注册顺序跑所有规律
//     5. 从同一状态计算本步所有 Modifier，再提交写入
//     6. 规律申请移除的点，按编号升序统一移除；物体随之消失或拆开（见 breakup.ts）
//
// 修改 sim 的入口只有这个文件导出的函数。view 拿到的是 SimView（只读接口）。

import { transformPoint } from './geometry';
import type { Definitions } from './definitions';
import { executeStep, type SimulationError, type StepContext } from './errors';
import { Triggers } from './triggers';
import { stepModifiers } from './modifiers';
import { STRICT_MATH_VERSION } from './strictMath';
import type { ObjectDesc, SceneData, ShapeDesc } from './sceneTypes';
import type { ActiveList } from './active';
import { activate, createActiveList, deactivate, hashActive, isActive, normalize } from './active';
import { registerObject, removePoints } from './breakup';
import type { Command, CommandLog } from './commands';
import type { ConnectionStore } from './connections';
import { addConnection, createConnectionStore, hashConnections } from './connections';
import { PHYSICS_STEPS_PER_RULE_STEP, RULE_DT } from './constants';
import { OBJECT_SPAWNED, type SimEvent } from './events';
import { HASH_SEED, hashInt, hashInts, hashToHex } from './hash';
import type { Physics, RayHit } from './physics';
import { createPhysics, physicsVersion, TRANSFORM_STRIDE } from './physics';
import type { PointStore } from './points';
import { addPoint, createPointStore, hashPoints, initializePoint, rememberValue } from './points';
import type { Rule, RuleContext } from './rules';
import type { SpatialIndex } from './spatial';
import { createSpatialIndex, queryRadius, rebuild, reserve } from './spatial';

/** 空间查询默认的桶边长。只影响快慢，不影响结果。 */
export const DEFAULT_SPATIAL_CELL_SIZE = 2;

export interface SimOptions {
  /** 按名称订阅永久效果的 MODIFIER_APPLIED 事件。默认不收集，不影响模拟指纹。 */
  observeModifiers?: readonly string[];
  /** 空间查询的桶边长。只影响快慢，不影响结果。 */
  spatialCellSize?: number;
  /** 初始加载、生成或拆分形成物体后的点列表。仅在回调内有效，先于步末净变化。 */
  onPointsBound?: (object: number, points: readonly number[]) => void;
  /** 新建或拆分重建碰撞体后，通过 read(id) 读取该点当前的生效值。 */
  onShapeReady?: (point: number, read: (id: number) => number | null) => void;
  /** 与属性通知相同，只报告规律步结束时仍存活的点的净变化。 */
  onTagChange?: (point: number, id: number, value: boolean) => void;
  /** 规律步结束时，仅通知仍存活且最终生效值改变的属性。 */
  onAttributeChange?: (point: number, id: number, value: number | null) => void;
}

export interface Sim {
  readonly triggers?: Triggers;
  readonly observedModifiers?: ReadonlySet<string>;
  definitions: Definitions;
  onPointsBound?: SimOptions['onPointsBound'];
  onShapeReady?: SimOptions['onShapeReady'];
  modified: Set<number>;
  tagChanges?: { before: Map<number, boolean>; notify: SimOptions['onTagChange'] };
  changes?: { before: Map<number, number | null>; notify: SimOptions['onAttributeChange'] };
  failure?: SimulationError;
  /** 已经走过的物理步数 */
  tick: number;
  physics: Physics;

  /**
   * 出现过的物体总数（含已移除的）。物体编号是 0..objectCount-1，不回收；
   * 生成和拆分都会产生新物体，按发生的顺序拿编号。
   */
  objectCount: number;
  /** 还在的物体数 */
  liveObjectCount: number;
  /** objectAlive[物体编号] = 1 表示还在 */
  objectAlive: Uint8Array;
  /** objectPoints[物体编号] = 它现在的点，按点编号升序。已移除的物体是空数组。 */
  objectPoints: number[][];
  /** 每个物体 TRANSFORM_STRIDE 个数：位置 xyz + 旋转四元数 xyzw。已移除的物体全是 0。 */
  transforms: Float32Array;

  points: PointStore;
  /** 点和点之间的连接 */
  connections: ConnectionStore;
  active: ActiveList;
  events: SimEvent[];
  rules: Rule[];
  /** 还没执行的输入命令 */
  commands: Command[];
  /** 执行过的输入命令（带步数）和回放所需的初始场景信息、Rapier 版本 */
  commandLog: CommandLog;
  ruleContext: RuleContext;

  spatial: SpatialIndex;
  /** 空间索引是在第几个物理步建的；和 tick 不同就说明过期了 */
  spatialTick: number;
  /** 规律在本规律步里申请移除的点编号（可能有重复） */
  removalRequests: number[];
}

const IDENTITY_ROTATION = [0, 0, 0, 1] as const;

/** 创建空的 sim。需要先 initPhysics()。 */
export function createSim(definitions: Definitions, options: SimOptions = {}): Sim {
  const observedModifiers = options.observeModifiers?.length ? new Set(options.observeModifiers) : undefined;
  if (observedModifiers) for (const name of observedModifiers) {
    const rule = definitions.modifiers.find(m => m.name === name);
    if (!rule) throw new Error('未知引用 modifiers.' + name);
    if (!rule.effects.some(e => e.type !== 'ModifyAttribute')) throw new Error('规律没有可订阅的永久效果 ' + name);
  }
  // 内容指纹独立于视图与场景取景框。改变执行语义时递增版本。
  const content = JSON.stringify([2, STRICT_MATH_VERSION, definitions]);
  let fingerprint = HASH_SEED;
  for (let i = 0; i < content.length; i++) fingerprint = hashInt(fingerprint, content.charCodeAt(i));
  const triggers = definitions.modifiers.some(r => r.trigger) ? new Triggers(definitions.modifiers, observedModifiers) : undefined;
  const sim: Sim = {
    triggers,
    observedModifiers,
    definitions,
    onPointsBound: options.onPointsBound,
    onShapeReady: options.onShapeReady,
    modified: new Set(),
    tagChanges: options.onTagChange || triggers?.tags ? { before: new Map(), notify: options.onTagChange } : undefined,
    changes: options.onAttributeChange || triggers?.attributes ? { before: new Map(), notify: options.onAttributeChange } : undefined,
    tick: 0,
    physics: createPhysics(),
    objectCount: 0,
    liveObjectCount: 0,
    objectAlive: new Uint8Array(64),
    objectPoints: [],
    transforms: new Float32Array(64 * TRANSFORM_STRIDE),
    points: createPointStore(definitions),
    connections: createConnectionStore(),
    active: createActiveList(),
    events: [],
    rules: [],
    commands: [],
    commandLog: { scene: '', sceneHash: '', contentHash: hashToHex(fingerprint), rapier: physicsVersion(), commands: [] },
    ruleContext: undefined as unknown as RuleContext,
    spatial: createSpatialIndex(options.spatialCellSize ?? DEFAULT_SPATIAL_CELL_SIZE),
    spatialTick: -1,
    removalRequests: [],
  };
  sim.ruleContext = createRuleContext(sim);
  return sim;
}

/** 释放 sim 占用的 wasm 内存。之后不能再使用这个 sim。 */
export function destroySim(sim: Sim): void {
  sim.physics.free();
}

function finiteFloat(value: number): boolean {
  return Number.isFinite(value) && Number.isFinite(Math.fround(value));
}

function finiteVector(values: readonly number[], size: number): boolean {
  if (!Array.isArray(values) || values.length !== size) return false;
  for (const value of values) if (!finiteFloat(value)) return false;
  return true;
}

function validatePose({ position, rotation }: Pick<ObjectDesc, 'position' | 'rotation'>): void {
  if (!finiteVector(position, 3) || (rotation !== undefined && !finiteVector(rotation, 4))) {
    throw new Error('生成物体：无效位置或旋转');
  }
}

/**
 * 检查物体定义：至少一个点，材料都存在，连接引用的点存在、不自连、不重复，
 * 并且所有点靠连接连成一片。有问题就报错，此时 sim 还没有被改动。
 */
function validateObject(sim: Sim, desc: ObjectDesc): void {
  validatePose(desc);
  const n = desc.points.length;
  if (n === 0) throw new Error('生成物体：至少要有一个点');
  for (const point of desc.points) {
    validatePose(point);
    const shape = point.shape;
    const dimensions = shape.kind === 'box' ? [shape.hx, shape.hy, shape.hz] : [shape.radius];
    if (!dimensions.every(d => finiteFloat(d) && Math.fround(d) > 0)) throw new Error('生成物体：无效形状尺寸');
    const initial = point.initial;
    if (initial) {
      const defs = sim.definitions;
      if (initial.values.length !== defs.attributes.length ||
          initial.values.some((v, i) => v === null ? defs.attributes[i]!.default !== null :
            !finiteFloat(v) ||
            v < (defs.attributes[i]!.min ?? -Infinity) || v > (defs.attributes[i]!.max ?? Infinity)) ||
          initial.tags.some(id => !Number.isInteger(id) || id < 0 || id >= defs.tags.length)) {
        throw new Error('生成物体：初始状态与定义不符');
      }
    }
    if (!isMaterial(sim, point.material)) throw new Error(`生成物体：未知的材料编号 ${point.material}`);
  }

  // 并查集：group[i] 指向 i 所在那一块的代表
  const group: number[] = [];
  for (let i = 0; i < n; i++) group.push(i);
  const find = (i: number): number => {
    while (group[i] !== i) i = group[i]!;
    return i;
  };
  const seen = new Set<number>();
  for (const [a, b] of desc.connections ?? []) {
    const valid = Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a < n && b < n && a !== b;
    if (!valid) throw new Error(`生成物体：连接 [${a}, ${b}] 引用的点不对`);
    const key = a < b ? a * n + b : b * n + a;
    if (seen.has(key)) throw new Error(`生成物体：连接 [${a}, ${b}] 重复了`);
    seen.add(key);
    group[find(a)] = find(b);
  }
  const root = find(0);
  for (let i = 1; i < n; i++) {
    if (find(i) !== root) throw new Error(`生成物体：点 ${i} 没有和其他点连成一片`);
  }
}

/** 生成一个物体：一个刚体，每个点一个碰撞形状，再加上连接。返回物体编号。 */
function spawnObject(sim: Sim, desc: ObjectDesc): number {
  const body = sim.physics.addBody(desc.position, desc.rotation ?? IDENTITY_ROTATION, desc.fixed ?? false);
  const id = registerObject(sim, body);

  const first = sim.points.count;
  const own = sim.objectPoints[id]!;
  for (const point of desc.points) {
    const rotation = point.rotation ?? IDENTITY_ROTATION;
    const pointId = addPoint(sim.points, id, point.shape, point.material, point.position, rotation);
    const binding = point.initial ?? sim.definitions.materials[point.material]!;
    initializePoint(sim.points, pointId, binding);
    if (sim.definitions.modifiers.length) activate(sim.active, pointId);
    sim.physics.addShape(id, pointId, point.shape, point.position, rotation);
    sim.onShapeReady?.(pointId, id => sim.ruleContext.attribute(pointId, id));
    own.push(pointId);
  }
  for (const [a, b] of desc.connections ?? []) addConnection(sim.connections, first + a, first + b);

  sim.physics.writeTransform(id, sim.transforms);
  sim.triggers?.bound(own, 'OnSpawn');
  sim.onPointsBound?.(id, own);
  // 点多了，空间索引过期
  sim.spatialTick = -1;
  return id;
}

/** 移除一个物体，等同于移除它的所有点。编号不存在或已移除时什么也不做。 */
function removeObject(sim: Sim, object: number): void {
  if (!(object >= 0 && object < sim.objectCount) || sim.objectAlive[object] !== 1) return;
  removePoints(sim, sim.objectPoints[object]!);
}

function isMaterial(sim: Sim, material: number): boolean {
  return Number.isInteger(material) && material >= 0 && material < sim.definitions.materials.length;
}

/**
 * 加载初始场景，每个 sim 只能加载一次，而且要在第 0 步之前；运行中生成物体要用 spawn 命令。
 * 场景名和加载完成时的状态哈希会记进命令日志的头部。
 */
export function loadScene(sim: Sim, scene: SceneData): void {
  if (sim.tick !== 0) throw new Error('loadScene 只能在模拟开始之前调用；运行中请用 spawn 命令');
  if (sim.commandLog.sceneHash !== '' || sim.objectCount !== 0) throw new Error('loadScene：这个 sim 已经加载过场景了');
  for (const object of scene.objects) {
    validateObject(sim, object);
    spawnObject(sim, object);
  }
  sim.commandLog = { ...sim.commandLog, scene: scene.name, sceneHash: hashToHex(hashState(sim)) };
}

/** 注册一条规律。规律按注册顺序执行。 */
export function registerRule(sim: Sim, rule: Rule): void {
  sim.rules.push(rule);
}

// 核心不引入 DOM 类型，只声明各运行环境共有的结构化克隆。
declare function structuredClone<T>(value: T): T;

/** 实时输入和回放共用入队校验。目标是否存活由下一物理步按执行顺序判断。 */
export function enqueueCommand(sim: Sim, command: Command): void {
  // 队列和日志共用快照，调用方可在入队后复用描述和初速度。
  command = command.type === 'spawn' ? structuredClone(command) : { ...command };
  switch (command.type) {
    case 'impulse': {
      if (!Number.isSafeInteger(command.object)) throw new Error('无效 impulse.object');
      const { ix, iy, iz, px, py, pz } = command;
      if (![ix, iy, iz, px, py, pz].every(finiteFloat)) {
        throw new Error('impulse 冲量与作用点需要有限的 Float32 数值');
      }
      break;
    }
    case 'spawn': {
      const { requestId, label, velocity } = command;
      if (label !== undefined && typeof label !== 'string') throw new Error('无效 spawn.label');
      if (requestId !== undefined && !Number.isSafeInteger(requestId)) throw new Error('无效 requestId');
      if (velocity !== undefined && !finiteVector(velocity, 3)) {
        throw new Error('无效初速度');
      }
      validateObject(sim, command.desc);
      break;
    }
    case 'setAttribute': {
      if (!Number.isSafeInteger(command.point)) throw new Error('无效 setAttribute.point');
      const { attribute, value } = command;
      if (!Number.isInteger(attribute) || !sim.definitions.attributes[attribute] || !finiteFloat(value)) {
        throw new Error('无效属性编号或数值');
      }
      break;
    }
    case 'remove':
      if (!Number.isSafeInteger(command.object)) throw new Error('无效 remove.object');
      break;
    default:
      throw new Error('未知命令类型');
  }
  sim.commands.push(command);
}

/** 读完事件后由驱动方调用。 */
export function clearEvents(sim: Sim): void {
  sim.events.length = 0;
}

function execute(sim: Sim, command: Command): void {
  switch (command.type) {
    case 'impulse':
      if (sim.objectAlive[command.object] === 1) {
        sim.physics.applyImpulseAtPoint(
          command.object, command.ix, command.iy, command.iz, command.px, command.py, command.pz,
        );
      }
      break;
    case 'spawn': {
      const { requestId, label, velocity } = command;
      const object = spawnObject(sim, command.desc);
      if (velocity) sim.physics.setVelocity(object, velocity);
      sim.events.push({ tick: sim.tick, kind: OBJECT_SPAWNED, object, requestId, ...(label !== undefined && { label }),
        points: sim.objectPoints[object]!.slice(), point: -1, other: -1, value: 0 });
      break;
    }
    case 'setAttribute': {
      const { point, attribute, value } = command;
      sim.ruleContext.setAttribute(point, attribute, value);
      break;
    }
    case 'remove':
      removeObject(sim, command.object);
      break;
  }
}

/** 物理阶段：执行输入命令，物理前进一步。 */
export function stepPhysics(sim: Sim): void {
  executeStep(sim, 'physics', runPhysics);
}

function runPhysics(sim: Sim, context: StepContext): void {
  const commands = sim.commands;
  for (let i = 0; i < commands.length; i++) {
    const command = commands[i]!;
    context.at = 'commands.' + i + ' ' + command.type;
    sim.commandLog.commands.push({ tick: sim.tick, command });
    execute(sim, command);
  }
  commands.length = 0;

  context.at = 'Rapier';
  sim.physics.step();
  sim.physics.readTransforms(sim.transforms);
  sim.tick++;
  sim.triggers?.physics(sim);
}

/** 刚走完的这个物理步之后，是否该跑规律阶段。 */
export function isRuleStepDue(sim: Sim): boolean {
  return sim.tick % PHYSICS_STEPS_PER_RULE_STEP === 0;
}

/** 规律阶段：跑所有规律，然后统一执行规律申请的移除。 */
export function stepRules(sim: Sim): void {
  executeStep(sim, 'rules', runRules);
}

function runRules(sim: Sim, context: StepContext): void {
  normalize(sim.active);
  for (const rule of sim.rules) {
    context.at = rule.name;
    rule.step(sim.ruleContext);
  }

  if (sim.definitions.modifiers.length) {
    // 原生规律的写入可能使休眠点首次满足临时效果条件。
    normalize(sim.active);
    if (sim.active.count || sim.modified.size || sim.triggers) stepModifiers(sim, context);
  }
  const requests = sim.removalRequests;
  if (requests.length > 0) {
    context.at = 'removePoints';
    removePoints(sim, requests);
    requests.length = 0;
  }
  if (sim.tagChanges) {
    context.at = 'onTagChange';
    const width = sim.definitions.tags.length;
    for (const [key, old] of sim.tagChanges.before) {
      const point = Math.floor(key / width), id = key % width;
      const value = sim.ruleContext.hasTag(point, id);
      if (sim.points.alive[point] && old !== value) {
        sim.triggers?.tag(point, id, value);
        sim.tagChanges.notify?.(point, id, value);
      }
    }
    sim.tagChanges.before.clear();
  }
  if (sim.changes) {
    context.at = 'onAttributeChange';
    const width = sim.definitions.attributes.length;
    for (const [key, old] of sim.changes.before) {
      const point = Math.floor(key / width), id = key % width;
      const value = sim.ruleContext.attribute(point, id);
      if (sim.points.alive[point] && old !== value) {
        sim.triggers?.attribute(point, id, old, value);
        sim.changes.notify?.(point, id, value);
      }
    }
    sim.changes.before.clear();
  }
}

/** 前进一个物理步（到了规律步就连规律一起跑）。 */
export function stepSim(sim: Sim): void {
  stepPhysics(sim);
  if (isRuleStepDue(sim)) stepRules(sim);
}

/** 按编号校验刚体状态、点的状态和活跃标记、归属及连接。 */
export function hashState(sim: Sim): number {
  let h = hashInts(HASH_SEED, [sim.tick, sim.objectCount], 2);
  h = hashInts(h, sim.objectAlive, sim.objectCount);
  h = sim.physics.hashState(h, sim.transforms);
  h = hashPoints(h, sim.points);
  h = hashActive(h, sim.active, sim.points.count);
  h = hashConnections(h, sim.connections);
  return sim.triggers ? sim.triggers.hash(h, sim) : h;
}

/** 点的世界坐标 = 物体位置 + 物体旋转作用在局部偏移上。只用加减乘，逐位确定。 */
export function pointWorldPosition(sim: Sim, point: number, out: { [index: number]: number }): void {
  const points = sim.points;
  const t = sim.transforms;
  const o = points.object[point]! * TRANSFORM_STRIDE;
  transformPoint(out, t[o]!, t[o + 1]!, t[o + 2]!, t[o + 3]!, t[o + 4]!, t[o + 5]!, t[o + 6]!,
    points.localX[point]!, points.localY[point]!, points.localZ[point]!);
}

/** 按所有还在的点的当前位置重建空间索引。同一个物理步里只建一次。 */
function ensureSpatialIndex(sim: Sim): void {
  if (sim.spatialTick === sim.tick) return;
  const index = sim.spatial;
  const points = sim.points;
  const n = points.count;
  reserve(index, n);
  const position = [0, 0, 0];
  for (let point = 0; point < n; point++) {
    const alive = points.alive[point]!;
    index.included[point] = alive;
    if (alive !== 1) continue;
    pointWorldPosition(sim, point, position);
    index.x[point] = position[0]!;
    index.y[point] = position[1]!;
    index.z[point] = position[2]!;
  }
  rebuild(index, n);
  sim.spatialTick = sim.tick;
}

function createRuleContext(sim: Sim): RuleContext {
  function rememberTag(point: number, id: number): void {
    if (!sim.tagChanges) return;
    const key = point * sim.definitions.tags.length + id;
    if (!sim.tagChanges.before.has(key)) sim.tagChanges.before.set(key, sim.ruleContext.hasTag(point, id));
  }
  const alive = (point: number) => sim.points.alive[point] === 1;

  return {
    get tick() { return sim.tick; },
    dt: RULE_DT,

    get activeCount() { return sim.active.count; },
    activeAt(index) {
      return sim.active.ids[index]!;
    },
    isActive(point) {
      return isActive(sim.active, point);
    },

    defaults(point) {
      return sim.definitions.materials[sim.points.material[point]!]!.values;
    },
    hasAttribute(point, id) {
      return (sim.points.present[id >>> 5]![point]! & (1 << (id & 31))) !== 0;
    },
    baseAttribute(point, id) {
      return sim.ruleContext.hasAttribute(point, id) ? sim.points.attributes[id]![point]! : null;
    },
    attribute(point, id) {
      return sim.ruleContext.hasAttribute(point, id) ? sim.points.effective[id]![point]! : null;
    },
    hasTag(point, id) {
      return (sim.points.tags[id >>> 5]![point]! & (1 << (id & 31))) !== 0;
    },
    position(point, out) {
      pointWorldPosition(sim, point, out);
    },
    nearby(point, radius, out) {
      if (!alive(point)) return 0;
      ensureSpatialIndex(sim);
      const index = sim.spatial;
      return queryRadius(index, index.x[point]!, index.y[point]!, index.z[point]!, radius, point, out);
    },

    // 写入：值有变化才算数，并把点加入活跃列表。已移除的点写不进去。
    // 浮点字段存在 Float32Array 里，所以先舍入到 float32 再比较“有没有变化”。
    setAttribute(point, id, value) {
      const def = sim.definitions.attributes[id]!;
      const v = Math.fround(Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, value)));
      if (!Number.isFinite(v)) throw new Error('属性溢出');
      const column = sim.points.attributes[id]!;
      if (!alive(point) || !sim.ruleContext.hasAttribute(point, id) || column[point] === v) return;
      rememberValue(sim, point, id);
      sim.points.effective[id]![point] = v;
      column[point] = v;
      activate(sim.active, point);
    },
    setTag(point, id, value) {
      if (!alive(point) || this.hasTag(point, id) === value) return;
      rememberTag(point, id);
      sim.points.tags[id >>> 5]![point]! ^= 1 << (id & 31);
      activate(sim.active, point);
    },
    setMaterial(point, material) {
      if (!isMaterial(sim, material)) throw new Error(`setMaterial：未知的材料编号 ${material}`);
      if (!alive(point) || sim.points.material[point] === material) return;
      for (let id = 0; id < sim.points.attributes.length; id++) rememberValue(sim, point, id);
      if (sim.tagChanges) for (let id = 0; id < sim.definitions.tags.length; id++) rememberTag(point, id);
      sim.points.material[point] = material;
      initializePoint(sim.points, point, sim.definitions.materials[material]!);
      activate(sim.active, point);
    },
    sleep(point) {
      deactivate(sim.active, point);
    },
    requestRemoval(point) {
      if (alive(point)) sim.removalRequests.push(point);
    },

    emit(kind, point, other, value) {
      sim.events.push({ tick: sim.tick, kind, object: -1, point, other, value });
    },
  };
}

// ---------------------------------------------------------------------------
// 给 view 的只读接口
// ---------------------------------------------------------------------------

/** 只读的数字数组（TypeScript 没有内置的只读类型化数组类型） */
export interface ReadonlyNumbers {
  readonly length: number;
  readonly [index: number]: number;
}

/** view 能看到的 sim：只有读取和只读查询，没有任何修改入口。 */
export interface SimView extends Pick<RuleContext, 'nearby' | 'hasAttribute' | 'baseAttribute' | 'attribute' | 'hasTag'> {
  readonly tick: number;
  /** 出现过的物体总数（含已移除的）。物体编号是 0..objectCount-1。 */
  readonly objectCount: number;
  /** 还在的物体数 */
  readonly liveObjectCount: number;
  objectAlive(object: number): boolean;
  /** 不存在或已移除时返回 false、0 或零向量。向量均为世界坐标 xyz。 */
  objectFixed(object: number): boolean;
  objectMass(object: number): number;
  objectVelocity(object: number, out: { [index: number]: number }): void;
  objectAngularVelocity(object: number, out: { [index: number]: number }): void;
  objectCenterOfMass(object: number, out: { [index: number]: number }): void;
  /** 以任意世界坐标为中心，按点编号升序写入球内的存活点，包含边界。 */
  nearbyAt(x: number, y: number, z: number, radius: number, out: Int32Array): number;
  /** 每个物体的变换占用的数值个数，位置 xyz 后接旋转四元数 xyzw。 */
  readonly transformStride: number;
  readonly transforms: ReadonlyNumbers;
  /** 物体现在的点，按点编号升序。已移除的物体返回空数组。 */
  objectPoints(object: number): readonly number[];

  /** 创建过的点总数（含已移除的）。每个点对应一个碰撞形状。 */
  readonly pointCount: number;
  /** 最近一次规律步开始时的活跃点数 */
  readonly activePointCount: number;
  readonly pointAlive: ReadonlyNumbers;
  /** 点现在属于哪个物体。物体拆开时会变。 */
  readonly pointObject: ReadonlyNumbers;
  pointShape(point: number): ShapeDesc;
  /** 点在所属物体局部坐标系里的位置和朝向，写进 out[0..6]（xyz + 四元数 xyzw）。创建后不变。 */
  pointLocalTransform(point: number, out: { [index: number]: number }): void;
  readonly pointMaterial: ReadonlyNumbers;
  /** 点的世界坐标（形状中心），写进 out[0..2] */
  pointPosition(point: number, out: { [index: number]: number }): void;

  readonly events: readonly SimEvent[];

  /** 射线命中的最近物体。只读查询，不改变模拟状态。 */
  raycast(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    maxDistance: number,
    out: RayHit,
  ): boolean;
}

export function viewOf(sim: Sim): SimView {
  return {
    get tick() { return sim.tick; },
    get objectCount() { return sim.objectCount; },
    get liveObjectCount() { return sim.liveObjectCount; },
    objectAlive(object) {
      return sim.objectAlive[object] === 1;
    },
    objectFixed: sim.physics.isFixed,
    objectMass: sim.physics.mass,
    objectVelocity(object, out) { sim.physics.vector(object, 'linvel', out); },
    objectAngularVelocity(object, out) { sim.physics.vector(object, 'angvel', out); },
    objectCenterOfMass(object, out) { sim.physics.vector(object, 'worldCom', out); },
    nearby: sim.ruleContext.nearby,
    nearbyAt(x, y, z, radius, out) {
      if (!(radius >= 0) || !Number.isFinite(radius) || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new RangeError('无效球形查询');
      }
      ensureSpatialIndex(sim);
      return queryRadius(sim.spatial, x, y, z, radius, -1, out);
    },
    transformStride: TRANSFORM_STRIDE,
    get transforms() { return sim.transforms; },
    objectPoints(object) {
      return sim.objectPoints[object] ?? [];
    },

    get pointCount() { return sim.points.count; },
    get activePointCount() { return sim.active.count; },
    get pointAlive() { return sim.points.alive; },
    get pointObject() { return sim.points.object; },
    pointShape(point) {
      return sim.points.shape[point]!;
    },
    pointLocalTransform(point, out) {
      const points = sim.points;
      out[0] = points.localX[point]!;
      out[1] = points.localY[point]!;
      out[2] = points.localZ[point]!;
      out[3] = points.localQx[point]!;
      out[4] = points.localQy[point]!;
      out[5] = points.localQz[point]!;
      out[6] = points.localQw[point]!;
    },
    get pointMaterial() { return sim.points.material; },
    hasAttribute: sim.ruleContext.hasAttribute,
    baseAttribute: sim.ruleContext.baseAttribute,
    attribute: sim.ruleContext.attribute,
    hasTag: sim.ruleContext.hasTag,
    pointPosition: sim.ruleContext.position,

    get events() { return sim.events; },

    raycast: sim.physics.castRay,
  };
}
