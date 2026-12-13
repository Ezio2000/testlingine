// sim 的行为测试。由 scripts/test-sim.mjs 运行（npm run test:sim）。
// 不依赖任何平台——wasm 的实例化函数由调用方传入。
//
// 测试规模的规矩见 README：每项功能固定几条，不写功能之间的两两组合。
// 这里直接测活跃列表、点的哈希和空间索引，import 了 sim 的内部文件；正常的上层代码只从 '@ningine/core' import。

import { debugScene } from './data/debugScene';
import { definitions, MATERIALS, MaterialId } from './data/materials';
import { SCENES } from './data/scenes';
import type { ObjectDesc, PointDesc, ShapeDesc } from '@ningine/core';
import type { CommandLog, RuleContext, Sim, WasmInstantiate } from '@ningine/core';
import {
  clearEvents,
  createSim,
  destroySim,
  enqueueCommand,
  hashState,
  hashToHex,
  initPhysics,
  loadScene,
  OBJECT_REMOVED,
  OBJECT_SPLIT,
  PHYSICS_STEPS_PER_RULE_STEP,
  POINT_REMOVED,
  physicsVersion,
  registerRule,
  replay,
  stepSim,
  TRANSFORM_STRIDE,
  viewOf,
} from '@ningine/core';
import type { ActiveList } from '../packages/core/active';
import { activate, createActiveList, deactivate, isActive, normalize } from '../packages/core/active';
import { HASH_SEED } from '../packages/core/hash';
import { hashPoints } from '../packages/core/points';
import { createSpatialIndex, queryRadius, rebuild, reserve } from '../packages/core/spatial';
import { createScenarioSim, runScenario, SCENARIO_STEPS } from './determinism';

export interface TestResult {
  name: string;
  ok: boolean;
  /** 失败时的说明 */
  detail: string;
}

// 调试场景里的编号（见 data/debugScene.ts）。物体 0-16 各有一个点，点编号和物体编号相同。
const GROUND = 0;
const FIRST_BOX = 5;
const TORCH = 17;
const TORCH_HEAD = 17; // 点
const TORCH_TAIL = 18; // 点
const BRIDGE = 20;
const BRIDGE_POINTS = [21, 22, 23, 24, 25];
const DEBUG_SCENE_POINTS = 26;

function activeIds(list: ActiveList): number[] {
  return Array.from(list.ids.subarray(0, list.count));
}

function newScene(): Sim {
  const sim = createSim(definitions);
  loadScene(sim, debugScene);
  return sim;
}

/** 只比较刚体，允许规律改变点的状态。 */
function hashPhysics(sim: Sim): number {
  return sim.physics.hashState(HASH_SEED, sim.transforms);
}

/** 测试里用来生成的小物体：上下两个点拼成的小方块 */
const SMALL_HALF: ShapeDesc = { kind: 'box', hx: 0.25, hy: 0.125, hz: 0.25 };
const SMALL_BOX: ObjectDesc = {
  position: [5, 3, 5],
  points: [
    { shape: SMALL_HALF, position: [0, 0.125, 0], material: MaterialId.wood },
    { shape: SMALL_HALF, position: [0, -0.125, 0], material: MaterialId.iron },
  ],
  connections: [[0, 1]],
};

const UNIT_BOX = { kind: 'box', hx: 0.5, hy: 0.5, hz: 0.5 } as const;
const UNIT_POINT = { shape: UNIT_BOX, position: [0, 0, 0], material: MaterialId.iron } as const;
const UNIT_BODY = { position: [0, 0, 0], points: [UNIT_POINT] } as const;

/** 用给定的物体搭一个临时场景 */
function sceneWith(objects: readonly ObjectDesc[]): Sim {
  const sim = createSim(definitions);
  loadScene(sim, { name: 'test', bounds: { min: [-1, -1, -1], max: [1, 1, 1] }, objects });
  return sim;
}

function distance(a: readonly number[], b: readonly number[]): number {
  return Math.sqrt((a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2);
}

function stepN(sim: Sim, steps: number): void {
  for (let i = 0; i < steps; i++) stepSim(sim);
}

/** 规律步里的活跃点，按遍历顺序 */
function visited(ctx: RuleContext): number[] {
  const ids: number[] = [];
  for (let i = 0; i < ctx.activeCount; i++) ids.push(ctx.activeAt(i));
  return ids;
}

export async function runSimTests(instantiate: WasmInstantiate): Promise<TestResult[]> {
  await initPhysics(instantiate);

  const results: TestResult[] = [];
  function test(name: string, body: () => void): void {
    try {
      body();
      results.push({ name, ok: true, detail: '' });
    } catch (error) {
      results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  function equal(actual: unknown, expected: unknown, what: string): void {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${what}：期望 ${e}，实际 ${a}`);
  }

  // ---------------------------------------------------------------- 活跃列表

  test('只读查询、生成回执和移除坐标不随物体销毁而改变', () => {
    const sim = sceneWith([{ ...UNIT_BODY, fixed: true }]), v = viewOf(sim);
    enqueueCommand(sim, { type: 'spawn', requestId: 123, desc: SMALL_BOX, velocity: [2, 0, 0] });
    stepSim(sim);
    const event = v.events[0]!;
    equal([event.kind, event.requestId, event.object, event.points], ['object-spawned', 123, 1, [1, 2]], '生成');
    const before = hashState(sim), out: number[] = [], ids = new Int32Array(3);
    equal([v.objectFixed(0), v.objectFixed(1), v.objectMass(1)], [true, false, 0.125], '刚体');
    v.objectVelocity(1, out);
    equal(out[0], 2, '速度');
    v.objectAngularVelocity(1, out);
    equal(out, [0, 0, 0], '角速度');
    v.objectCenterOfMass(1, out);
    equal(out, Array.from(sim.transforms.slice(7, 10)), '重心');
    equal([v.nearby(1, 0.3, ids), ids[0]], [1, 2], '邻居');
    equal(hashState(sim), before, '只读');
    v.pointPosition(1, out);
    enqueueCommand(sim, { type: 'remove', object: 1 });
    stepSim(sim);
    equal(v.events[1]!.position, out, '移除点坐标');
    equal(event.points, [1, 2], '部位快照');
    clearEvents(sim);
    enqueueCommand(sim, { type: 'spawn', requestId: 0, desc: SMALL_BOX });
    enqueueCommand(sim, { type: 'remove', object: 2 });
    stepSim(sim);
    equal(v.events.map(e => e.kind), ['object-spawned', POINT_REMOVED, POINT_REMOVED, OBJECT_REMOVED], '同一步生成与移除');
    equal(v.events[0]!.points, [3, 4], '同一步的部位快照');
    equal(v.events[3]!.position, SMALL_BOX.position, '刚体最后位置');
    equal([v.objectMass(1), v.nearby(1, 1, ids)], [0, 0], '已移除');
    destroySim(sim);
  });

  test('命令写属性可回放，标签通知只含存活点的净变化', () => {
    const changes: unknown[] = [];
    function setup() {
      const sim = createSim(definitions, { onTagChange: (...args) => changes.push(args) });
      loadScene(sim, { name: 'test', bounds: { min: [-1,-1,-1], max: [1,1,1] }, objects: [SMALL_BOX] });
      registerRule(sim, { name: 'tags', step(ctx) {
        ctx.setTag(0, 0, true);
        if (ctx.tick === 6) {
          ctx.setTag(0, 0, false);
          ctx.setTag(1, 0, true);
          ctx.requestRemoval(1);
        } else if (ctx.tick === 18) ctx.setMaterial(0, MaterialId.iron);
      } });
      return sim;
    }
    const sim = setup(), copy = setup();
    enqueueCommand(sim, { type: 'setAttribute', point: 0, attribute: 0, value: 700 });
    stepN(sim, 12);
    equal(viewOf(sim).attribute(0, 0), 700, '写入属性');
    replay(copy, JSON.parse(JSON.stringify(sim.commandLog)), 12);
    equal(hashState(copy), hashState(sim), '回放');
    stepN(sim, 6);
    equal(changes, [[0, 0, true], [0, 0, true], [0, 0, false]], '标签变化');
    destroySim(sim);
    destroySim(copy);
  });

  test('活跃列表：乱序、重复加入后按编号升序遍历，每点只出现一次', () => {
    const list = createActiveList();
    for (const id of [9, 2, 13, 2, 0, 7, 9]) activate(list, id);
    normalize(list);
    equal(activeIds(list), [0, 2, 7, 9, 13], '遍历顺序');
  });

  test('活跃列表：移出的点不再被遍历', () => {
    const list = createActiveList();
    for (const id of [3, 1, 2]) activate(list, id);
    normalize(list);
    deactivate(list, 2);
    equal(isActive(list, 2), false, '移出后立刻查询');
    normalize(list);
    equal(activeIds(list), [1, 3], '遍历顺序');
  });

  test('活跃列表：移出后又加入的点只出现一次', () => {
    const list = createActiveList();
    for (const id of [5, 6]) activate(list, id);
    normalize(list);
    deactivate(list, 5);
    activate(list, 5);
    deactivate(list, 6);
    activate(list, 6);
    deactivate(list, 6);
    normalize(list);
    equal(activeIds(list), [5], '遍历顺序');
  });

  test('活跃列表：新加入的点要到下一次 normalize 才进入遍历范围', () => {
    const list = createActiveList();
    activate(list, 8);
    normalize(list);
    activate(list, 3);
    equal(activeIds(list), [8], 'normalize 之前');
    equal(isActive(list, 3), true, '新加入的点已经算活跃');
    normalize(list);
    equal(activeIds(list), [3, 8], 'normalize 之后');
  });

  test('活跃列表：超出初始容量会自动扩容', () => {
    const list = createActiveList(4);
    const expected: number[] = [];
    for (let id = 999; id >= 0; id -= 3) activate(list, id);
    for (let id = 0; id <= 999; id += 3) expected.push(id);
    normalize(list);
    equal(activeIds(list), expected, '遍历顺序');
  });

  // -------------------------------------------------------------------- 规律

  test('规律：每 6 个物理步运行一次，每次代表 0.1 秒', () => {
    const sim = sceneWith([]);
    const ticks: number[][] = [];
    registerRule(sim, { name: 'count', step: (ctx) => ticks.push([ctx.tick, ctx.dt]) });
    stepN(sim, 600);
    destroySim(sim);
    equal(ticks, Array.from({ length: 100 }, (_, i) => [(i + 1) * 6, 0.1]), '规律步和时长');
  });

  test('规律：按注册顺序执行', () => {
    const sim = sceneWith([]);
    const order: string[] = [];
    for (const name of ['b', 'a', 'c']) registerRule(sim, { name, step: () => order.push(name) });
    stepN(sim, 12);
    destroySim(sim);
    equal(order, ['b', 'a', 'c', 'b', 'a', 'c'], '执行顺序');
  });

  test('规律：写入的状态可立即读回，只有存储值改变时才激活', () => {
    const sim = newScene();
    const seen: number[][] = [];
    const heat = Math.fround(0.1);
    const wetness = Math.fround(0.2);
    const charge = Math.fround(-0.3);
    registerRule(sim, {
      name: 'write',
      step(ctx) {
        const active = visited(ctx);
        seen.push(active);
        if (seen.length === 3) return;
        // 初始值不变时不激活。第二步让点休眠，重写舍入到 float32 后相同的非零值。
        ctx.setAttribute(0, 0, 0);
        ctx.setTag(1, 0, false);
        ctx.setAttribute(3, 1, 0);
        ctx.setAttribute(5, 2, 0);
        for (const point of active) ctx.sleep(point);
        ctx.setAttribute(9, 0, 0.1);
        ctx.setTag(2, 0, true);
        ctx.setAttribute(11, 1, 0.2);
        ctx.setAttribute(4, 2, -0.3);
        equal([ctx.attribute(9, 0), ctx.hasTag(2, 0), ctx.attribute(11, 1), ctx.attribute(4, 2)],
          [heat, true, wetness, charge], '规律读回的状态');
      },
    });
    stepN(sim, 18);
    const view = viewOf(sim);
    equal(seen, [[], [2, 4, 9, 11], []], '首次写入和重复写入后的活跃点');
    equal([view.attribute(9, 0), Number(view.hasTag(2, 0)), view.attribute(11, 1), view.attribute(4, 2)],
      [heat, 1, wetness, charge], '只读接口的状态');
    destroySim(sim);
  });

  test('规律：本步新激活的点下一步才被遍历，后面的规律能立刻读到新值', () => {
    const sim = newScene();
    const log: [number, boolean, number][] = [];
    registerRule(sim, { name: 'first', step: (ctx) => ctx.setAttribute(6, 0, 3) });
    registerRule(sim, {
      name: 'second',
      step: (ctx) => log.push([ctx.activeCount, ctx.isActive(6), ctx.attribute(6, 0)!]),
    });
    stepN(sim, 12);
    destroySim(sim);
    equal(log, [[0, true, 3], [1, true, 3]], '第二条规律读到的遍历数、活跃标记和热量');
  });

  test('规律：sleep 把点移出活跃列表；之后再写入会重新激活', () => {
    const sim = newScene();
    const seen: number[][] = [];
    const flags: boolean[] = [];
    let step = 0;
    registerRule(sim, {
      name: 'sleep',
      step(ctx) {
        step++;
        seen.push(visited(ctx));
        if (step === 1) {
          ctx.setAttribute(2, 0, 1);
          ctx.setAttribute(9, 0, 1);
          ctx.setAttribute(13, 0, 1);
        }
        if (step === 2) {
          ctx.sleep(2);
          flags.push(ctx.isActive(2));
          // 9：先睡再写入新值，应该保持活跃且只出现一次
          ctx.sleep(9);
          ctx.setAttribute(9, 0, 2);
        }
        if (step === 3) ctx.sleep(13);
        if (step === 4) ctx.setAttribute(2, 2, 7);
      },
    });
    stepN(sim, 30);
    destroySim(sim);
    equal(seen, [[], [2, 9, 13], [9, 13], [9], [2, 9]], '五个规律步里遍历到的点');
    equal(flags, [false], 'sleep 之后立刻查询 isActive');
  });

  test('规律：读到的是点的材料属性，里面没有名字或物体身份', () => {
    const sim = newScene();
    const view = viewOf(sim);
    const head = TORCH_HEAD;
    const tail = TORCH_TAIL;
    let headProps: unknown;
    let tailProps: unknown;
    let contextKeys: string[] = [];
    registerRule(sim, {
      name: 'props',
      step(ctx) {
        headProps = ctx.defaults(head);
        tailProps = ctx.defaults(tail);
        contextKeys = Object.keys(ctx);
      },
    });
    stepN(sim, 6);
    destroySim(sim);
    equal(view.objectPoints(TORCH), [head, tail], '火炬的点');
    equal(headProps, definitions.materials[MaterialId.wood]!.values, '火炬头（木）');
    equal(tailProps, definitions.materials[MaterialId.iron]!.values, '火炬柄（铁）');
    equal(Object.keys(headProps as object).includes('name'), false, '属性里没有 name');
    const identity = contextKeys.filter((key) => /object|body|name|kind|shape/i.test(key));
    equal(identity, [], '规律上下文里和物体身份有关的成员');
  });

  test('规律：点的世界坐标包含刚体平移和旋转', () => {
    // 局部偏移 (0, ±0.125, 0) 绕 z 旋转后为 (∓0.12, ±0.035, 0)。自由落体只改变平移。
    const sim = sceneWith([{ ...SMALL_BOX, rotation: [0, 0, 0.6, 0.8] }, UNIT_BODY]);
    const view = viewOf(sim);
    const position = [0, 0, 0];
    const heights: number[] = [];
    registerRule(sim, {
      name: 'position',
      step(ctx) {
        const y = view.transforms[1]!;
        heights.push(y);
        ctx.position(2, position);
        const t = view.transforms;
        equal(position, [t[TRANSFORM_STRIDE], t[TRANSFORM_STRIDE + 1], t[TRANSFORM_STRIDE + 2]], '无偏移的点与物体重合');
        for (const point of [0, 1]) {
          const sign = point === 0 ? 1 : -1;
          ctx.position(point, position);
          const expected = [5 - sign * 0.12, y + sign * 0.035, 5];
          equal(distance(position, expected) < 1e-5, true, '局部偏移应随刚体旋转');
        }
      },
    });
    stepN(sim, 12);
    destroySim(sim);
    equal(heights[1]! < heights[0]!, true, '两次查询之间物体确实下落了');
  });

  test('规律：只改点的状态时，不影响物理结果', () => {
    const plain = newScene();
    stepN(plain, 300);
    const expected = hashPhysics(plain);
    destroySim(plain);

    const sim = newScene();
    registerRule(sim, {
      name: 'busy',
      step(ctx) {
        for (let point = 0; point < 13; point++) {
          ctx.setAttribute(point, 0, ctx.attribute(point, 0)! + 1);
          ctx.setTag(point, 0, !ctx.hasTag(point, 0));
        }
        ctx.emit('busy', 0, -1, ctx.tick);
      },
    });
    stepN(sim, 300);
    const actual = hashPhysics(sim);
    destroySim(sim);
    equal(actual, expected, '刚体状态哈希');
  });

  // -------------------------------------------------------------------- 事件

  test('事件：带物理步数戳，按发出顺序排列，clearEvents 之后清空', () => {
    const sim = newScene();
    registerRule(sim, { name: 'one', step: (ctx) => ctx.emit('ignite', 3, -1, 1.5) });
    registerRule(sim, { name: 'two', step: (ctx) => ctx.emit('spread', 3, 4, ctx.tick) });
    stepN(sim, 12);
    const view = viewOf(sim);
    equal(view.events, [
      { tick: 6, kind: 'ignite', object: -1, point: 3, other: -1, value: 1.5 },
      { tick: 6, kind: 'spread', object: -1, point: 3, other: 4, value: 6 },
      { tick: 12, kind: 'ignite', object: -1, point: 3, other: -1, value: 1.5 },
      { tick: 12, kind: 'spread', object: -1, point: 3, other: 4, value: 12 },
    ], '事件列表');
    clearEvents(sim);
    equal(view.events.length, 0, '清空后的事件数');
    stepN(sim, 5);
    equal(view.events.length, 0, '没到规律步时不会有新事件');
    destroySim(sim);
  });

  test('事件：移除时先逐点发“点被移除”，再发带物体编号的“物体被移除”；命令移除和规律移除都发', () => {
    const sim = newScene();
    const view = viewOf(sim);
    let ruleStep = 0;
    registerRule(sim, {
      name: 'request',
      step(ctx) {
        ruleStep++;
        // 点 12、5、8 分别是物体 12、5、8 唯一的点；乱序申请，点 5 申请两次
        if (ruleStep === 2) for (const point of [12, 5, 8, 5]) ctx.requestRemoval(point);
      },
    });
    const removed = (): string[] =>
      view.events
        .filter((event) => event.kind === POINT_REMOVED || event.kind === OBJECT_REMOVED)
        .map((event) => `${event.tick} ${event.kind} object=${event.object} point=${event.point}`);

    stepN(sim, 3);
    enqueueCommand(sim, { type: 'remove', object: TORCH });
    enqueueCommand(sim, { type: 'remove', object: TORCH }); // 重复移除
    enqueueCommand(sim, { type: 'remove', object: 9999 }); // 不存在
    equal(removed(), [], '命令入队后、执行前没有事件');
    stepSim(sim);
    equal(removed(), [
      `3 ${POINT_REMOVED} object=${TORCH} point=${TORCH_HEAD}`,
      `3 ${POINT_REMOVED} object=${TORCH} point=${TORCH_TAIL}`,
      `3 ${OBJECT_REMOVED} object=${TORCH} point=-1`,
    ], '命令移除：每个点一条，物体一条；重复的和不存在的不发');

    clearEvents(sim);
    stepN(sim, 8);
    equal(removed(), [
      `12 ${POINT_REMOVED} object=5 point=5`,
      `12 ${POINT_REMOVED} object=8 point=8`,
      `12 ${POINT_REMOVED} object=12 point=12`,
      `12 ${OBJECT_REMOVED} object=5 point=-1`,
      `12 ${OBJECT_REMOVED} object=8 point=-1`,
      `12 ${OBJECT_REMOVED} object=12 point=-1`,
    ], '规律移除：先是点（升序），再是物体（升序）');
    equal(view.events.some((event) => event.kind === OBJECT_SPLIT), false, '没有物体拆开');
    destroySim(sim);
  });

  // ---------------------------------------------------------------- 输入命令

  test('命令：冲量在下一个物理步生效', () => {
    // 推那摞盒子最上面的一个：它上面没有东西压着，可以自由上升
    const target = FIRST_BOX + 3;
    const o = target * TRANSFORM_STRIDE;

    const control = newScene();
    stepN(control, 121);
    const controlY = control.transforms[o + 1]!;
    destroySim(control);

    const sim = newScene();
    stepN(sim, 120);
    enqueueCommand(sim, { type: 'impulse', object: target, ix: 0, iy: 5, iz: 0, px: sim.transforms[o]!, py: sim.transforms[o + 1]!, pz: sim.transforms[o + 2]! });
    const before = sim.transforms[o + 1]!;
    equal(sim.commands.length, 1, '入队后、执行前的队列长度');
    stepSim(sim);
    const after = sim.transforms[o + 1]!;
    equal(sim.commands.length, 0, '执行后的队列长度');
    destroySim(sim);
    // 质量 1、冲量 5 → 速度 5，一步（1/60 秒）上升约 0.08
    equal(after > before + 0.05, true, `被推的盒子应该上升（${before} → ${after}）`);
    equal(after > controlY + 0.05, true, `应该高于没被推的对照（对照 ${controlY}，实际 ${after}）`);
  });

  test('命令：对固定物体和不存在的物体施加冲量没有任何效果', () => {
    const control = newScene();
    stepN(control, 200);
    const expected = hashState(control);
    destroySim(control);

    const sim = newScene();
    stepN(sim, 100);
    enqueueCommand(sim, { type: 'impulse', object: GROUND, ix: 50, iy: 50, iz: 50, px: 0, py: 0, pz: 0 });
    enqueueCommand(sim, { type: 'impulse', object: 9999, ix: 50, iy: 50, iz: 50, px: 0, py: 0, pz: 0 });
    enqueueCommand(sim, { type: 'impulse', object: -1, ix: 50, iy: 50, iz: 50, px: 0, py: 0, pz: 0 });
    stepN(sim, 100);
    const actual = hashState(sim);
    destroySim(sim);
    equal(actual, expected, '状态哈希');
  });

  // ---------------------------------------------------------------- 只读查询

  test('射线查询：能命中正下方的物体，打空时返回 false', () => {
    const sim = newScene();
    stepN(sim, 1);
    const view = viewOf(sim);
    const hit = { body: -1, distance: 0 };
    // 那摞盒子在 x = -3 附近，最上面一个是物体 8，顶面高度 4
    equal(view.raycast(-3, 20, 0, 0, -1, 0, 100, hit), true, '从盒子堆正上方往下');
    equal(hit.body, FIRST_BOX + 3, '命中的物体');
    equal(Math.abs(hit.distance - 16) < 0.05, true, `命中距离应约为 16（实际 ${hit.distance}）`);
    equal(view.raycast(6, 20, 6, 0, -1, 0, 100, hit), true, '从空地正上方往下');
    equal(hit.body, GROUND, '命中地面');
    equal(view.raycast(-3, 20, 0, 0, 1, 0, 100, hit), false, '朝天上打');
    equal(view.raycast(-3, 20, 0, 0, -1, 0, 5, hit), false, '射程不够');
    destroySim(sim);
  });

  test('射线查询：是只读的，穿插在模拟中间不改变结果', () => {
    const control = newScene();
    stepN(control, 300);
    const expected = hashState(control);
    destroySim(control);

    const sim = newScene();
    const view = viewOf(sim);
    const hit = { body: -1, distance: 0 };
    let hits = 0;
    for (let step = 0; step < 300; step++) {
      for (let k = 0; k < 6; k++) {
        if (view.raycast(-7.5 + k * 3 + (step % 7) * 0.1, 15, 12, 0, -0.75, -0.65, 100, hit)) hits++;
      }
      stepSim(sim);
    }
    const actual = hashState(sim);
    destroySim(sim);
    equal(hits > 0, true, '只读查询覆盖实际命中');
    equal(actual, expected, '状态哈希');
  });

  // -------------------------------------------------------------------- 回放

  // 两个测试只读同一次基准运行的结果，回放和不同桶大小的模拟各自新建。
  let scenario: ReturnType<typeof runScenario> | undefined;
  const baseline = () => (scenario ??= runScenario());

  test('回放：日志经过 JSON 往返后仍能重现各检查点，删去命令只影响之后的结果', () => {
    function replayScenario(log: CommandLog): string[] {
      const sim = createScenarioSim();
      const checkpoints: string[] = [];
      try {
        replay(sim, log, SCENARIO_STEPS, (current) => {
          if (current.tick % 100 === 0) checkpoints.push(hashToHex(hashState(current)));
        });
        return checkpoints;
      } finally {
        destroySim(sim);
      }
    }

    const original = baseline();
    const initial = newScene();
    equal(original.log.sceneHash, hashToHex(hashState(initial)), '生成、移除和拆分后日志仍记录初始状态');
    destroySim(initial);
    equal([original.log.scene, original.log.rapier], [debugScene.name, physicsVersion()], '日志头部：场景名和 Rapier 版本');
    equal(original.log.commands.map((entry) => `${entry.tick}:${entry.command.type}`), [
      '120:impulse', '180:spawn', '200:spawn', '300:impulse', '420:remove', '450:impulse',
    ], '日志里记下的命令');
    const restored = JSON.parse(JSON.stringify(original.log)) as CommandLog;
    equal(replayScenario(restored), original.checkpoints, '日志经 JSON 往返后回放的哈希');
    // 反过来验证这个比较是有效的：少一条命令，后面的哈希就应该不同
    const shortened = { ...original.log, commands: original.log.commands.filter((entry) => entry.tick !== 300) };
    const diverged = replayScenario(shortened);
    equal(diverged.slice(0, 3), original.checkpoints.slice(0, 3), '少了第 300 步的命令：前 300 步仍然相同');
    equal(diverged[3] !== original.checkpoints[3], true, '少了第 300 步的命令：第 400 步应该不同');
  });

  test('回放：场景名、场景内容或 Rapier 版本对不上时直接报错，一步都不走', () => {
    const source = newScene();
    const log: CommandLog = {
      ...source.commandLog,
      commands: [{ tick: 0, command: { type: 'remove', object: TORCH } }],
    };
    destroySim(source);
    function attempt(candidate: CommandLog, expectedError: string, scene: typeof debugScene | null = debugScene) {
      const sim = createSim(definitions);
      if (scene) loadScene(sim, scene);
      let steps = 0;
      let error = '';
      try {
        replay(sim, candidate, 10, () => steps++);
      } catch (thrown) {
        error = thrown instanceof Error ? thrown.message : String(thrown);
      }
      const result = [sim.tick, steps, viewOf(sim).objectAlive(TORCH)];
      destroySim(sim);
      if (expectedError) {
        equal(error.includes(expectedError), true, expectedError + '，实际报错为 ' + error);
        equal(result, [0, 0, scene !== null], '头部不符时不步进、不执行命令');
      } else {
        equal([error, ...result], ['', 10, 10, false], '头部一致时正常回放');
      }
    }

    attempt(log, '');
    attempt({ ...log, scene: 'stress' }, '场景不一致');
    attempt(log, '场景不一致', null);
    attempt({ ...log, rapier: '0.0.0' }, 'Rapier 版本不一致');
    // 同名场景，只改地面的形状尺寸。
    const objects = debugScene.objects.slice();
    const ground = objects[GROUND]!;
    objects[GROUND] = { ...ground, points: [{ ...ground.points[0]!, shape: UNIT_BOX }] };
    attempt(log, '场景内容不一致', { ...debugScene, objects });
  });

  // ------------------------------------------------------------ 生成和移除

  test('生成：下一步按入队顺序分配物体和点的编号，并按同样的顺序记录命令', () => {
    const sim = newScene();
    const view = viewOf(sim);
    const objectsBefore = view.objectCount;
    const pointsBefore = view.pointCount;
    stepN(sim, 10);
    const first = { type: 'spawn', desc: SMALL_BOX } as const;
    const second = { type: 'spawn', desc: { ...SMALL_BOX, position: [5, 6, 5] } } as const;
    enqueueCommand(sim, first);
    enqueueCommand(sim, second);
    equal(view.objectCount, objectsBefore, '入队后、执行前的物体数');
    stepSim(sim);
    equal(view.objectCount, objectsBefore + 2, '执行后的物体数');
    equal(view.liveObjectCount, objectsBefore + 2, '还在的物体数');
    equal(
      [view.objectPoints(objectsBefore), view.objectPoints(objectsBefore + 1)],
      [[pointsBefore, pointsBefore + 1], [pointsBefore + 2, pointsBefore + 3]],
      '两个新物体的点',
    );
    equal(view.pointCount, pointsBefore + 4, '点数');
    equal(view.objectAlive(objectsBefore + 1), true, '新物体还在');
    const y = (id: number) => view.transforms[id * TRANSFORM_STRIDE + 1]!;
    equal(Math.abs(y(objectsBefore) - 3) < 0.01 && Math.abs(y(objectsBefore + 1) - 6) < 0.01, true, '编号对应入队顺序');
    equal(sim.commandLog.commands, [{ tick: 10, command: first }, { tick: 10, command: second }], '同一步的日志顺序');
    destroySim(sim);
  });

  test('移除：通过命令移除后物体和它的点都不在了，编号不回收', () => {
    const sim = newScene();
    const view = viewOf(sim);
    const total = view.objectCount;
    const target = FIRST_BOX + 3; // 盒子堆最上面一个
    const point = view.objectPoints(target)[0]!;
    const hit = { body: -1, distance: 0 };
    stepN(sim, 1);
    view.raycast(-3, 20, 0, 0, -1, 0, 100, hit);
    equal(hit.body, target, '移除前射线命中的物体');

    enqueueCommand(sim, { type: 'remove', object: target });
    stepSim(sim);
    equal(view.objectAlive(target), false, '物体还在吗');
    equal(view.pointAlive[point], 0, '它的点还在吗');
    equal([view.objectCount, view.liveObjectCount], [total, total - 1], '总数不变，还在的少一个');
    view.raycast(-3, 20, 0, 0, -1, 0, 100, hit);
    equal(hit.body, target - 1, '移除后射线命中的是下面那个盒子');

    // 再移除一次、移除不存在的、对已移除的施加冲量：都没有效果，也不报错
    enqueueCommand(sim, { type: 'remove', object: target });
    enqueueCommand(sim, { type: 'remove', object: 9999 });
    enqueueCommand(sim, { type: 'impulse', object: target, ix: 9, iy: 9, iz: 9, px: 0, py: 0, pz: 0 });
    enqueueCommand(sim, { type: 'spawn', desc: SMALL_BOX });
    stepSim(sim);
    equal(view.liveObjectCount, total, '重复移除不会多减，新生成的加一个');
    equal(view.objectCount, total + 1, '新物体拿到的是新编号，不占用被移除的编号');
    equal(view.objectAlive(target), false, '被移除的编号没有被复用');
    destroySim(sim);
  });

  test('移除：规律申请的移除在本规律步结束时统一执行，结果和申请的先后无关', () => {
    // 点 5、8、12 是物体 5、8、12 唯一的点（物体消失）；点 23 是桥中间一节（桥拆成两个物体）；
    // 点 17 是火炬头（火炬少一个点）
    function runWith(order: readonly number[]): { during: boolean[]; after: boolean[]; gone: number; split: number[][]; hash: number } {
      const sim = newScene();
      const view = viewOf(sim);
      const during: boolean[] = [];
      let step = 0;
      registerRule(sim, {
        name: 'request',
        step(ctx) {
          step++;
          if (step === 2) for (const point of order) ctx.requestRemoval(point);
        },
      });
      // 移除之后再生成几个挤在一起的物体：物理引擎会把空出来的内部位置分给它们，
      // 所以如果移除的执行顺序不固定，后面的碰撞结果就可能不同
      const spawnAfter = (x: number, y: number): void =>
        enqueueCommand(sim, { type: 'spawn', desc: { ...SMALL_BOX, position: [x, y, 0.1 * y] } });
      registerRule(sim, {
        name: 'observe',
        step() {
          if (step === 2) during.push(view.objectAlive(5), view.objectAlive(8), view.objectAlive(12), view.pointAlive[23] === 1);
        },
      });
      stepN(sim, 20);
      const split = [view.objectPoints(BRIDGE).slice(), view.objectPoints(view.objectCount - 1).slice()];
      for (let i = 0; i < 6; i++) spawnAfter(-3 + 0.15 * i, 3 + 0.6 * i);
      stepN(sim, 280);
      const result = {
        during,
        after: [view.objectAlive(5), view.objectAlive(8), view.objectAlive(12), view.pointAlive[23] === 1],
        gone: view.objectCount - view.liveObjectCount,
        split,
        hash: hashState(sim),
      };
      destroySim(sim);
      return result;
    }
    const a = runWith([12, 23, 5, 17, 8, 5, 12]); // 乱序，还有重复
    const b = runWith([5, 8, 12, 17, 23]);
    equal(a.during, [true, true, true, true], '同一个规律步里，后面的规律看到物体和点都还在');
    equal(a.after, [false, false, false, false], '规律步结束后');
    equal(a.gone, 3, '消失的物体数（重复申请不会多移除）');
    equal(a.split, [[21, 22], [24, 25]], '桥拆成的两个物体各自的点');
    equal(a.hash, b.hash, '乱序申请和按顺序申请的状态哈希');
  });

  test('移除：已移除的点不再被规律遍历、不出现在邻近查询里、也写不进去', () => {
    const sim = newScene();
    const view = viewOf(sim);
    const head = TORCH_HEAD;
    const tail = TORCH_TAIL;
    const near = new Int32Array(64);
    const log: string[] = [];
    let step = 0;
    registerRule(sim, {
      name: 'dead-points',
      step(ctx) {
        step++;
        if (step === 1) {
          ctx.setAttribute(head, 0, 1);
          ctx.setAttribute(tail, 0, 1);
          ctx.setAttribute(0, 0, 1);
        }
        if (step === 2) ctx.requestRemoval(head);
        if (step === 3) {
          ctx.setAttribute(head, 0, 99);
          log.push(`visited=${visited(ctx)} headActive=${ctx.isActive(head)} nearHead=${ctx.nearby(head, 100, near)}`);
          // 从点 0 出发、半径足够大：应该能查到其他所有还在的点，其中没有火炬头
          const count = ctx.nearby(0, 100, near);
          const found = Array.from(near.subarray(0, count));
          log.push(`headInResult=${found.includes(head)} tailInResult=${found.includes(tail)} count=${count}`);
        }
      },
    });
    stepN(sim, 18);
    equal(log, [
      `visited=0,${tail} headActive=false nearHead=0`,
      `headInResult=false tailInResult=true count=${DEBUG_SCENE_POINTS - 2}`,
    ], '第三个规律步看到的情况');
    equal(view.attribute(head, 0), 1, '已移除的点写不进去（热量仍是移除前的值）');
    destroySim(sim);
  });

  // ------------------------------------------------------------ 点的移除和拆分

  test('移除点：它的形状和连接消失，发出事件，物体的其余部分还在', () => {
    const sim = newScene();
    const view = viewOf(sim);
    const hit = { body: -1, distance: 0 };
    const end = BRIDGE_POINTS[4]!; // 桥最右边一节，中心在 x = 2
    let step = 0;
    registerRule(sim, {
      name: 'remove-end',
      step(ctx) {
        step++;
        if (step === 1) ctx.setAttribute(end, 0, 1); // 先激活它，后面检查它会不会被移出活跃列表
        if (step === 2) ctx.requestRemoval(end);
      },
    });
    stepN(sim, 6);
    view.raycast(1.7, 20, 5.5, 0, -1, 0, 100, hit);
    equal(hit.body, BRIDGE, '移除前，从最右一节正上方往下打，命中的是桥');
    // 连接表里桥的四条连接：创建顺序是 21-22、22-23、23-24、24-25
    const bridgeConnections = (): number[] => {
      const alive: number[] = [];
      for (let c = 0; c < sim.connections.count; c++) {
        if (BRIDGE_POINTS.includes(sim.connections.a[c]!)) alive.push(sim.connections.alive[c]!);
      }
      return alive;
    };
    equal(bridgeConnections(), [1, 1, 1, 1], '移除前桥上的连接');

    clearEvents(sim);
    stepN(sim, 6);
    equal(view.events.map((event) => `${event.kind} object=${event.object} point=${event.point}`), [
      `${POINT_REMOVED} object=${BRIDGE} point=${end}`,
    ], '事件：只有一条“点被移除”，没有物体消失或拆开');
    equal(view.pointAlive[end], 0, '点还在吗');
    equal(isActive(sim.active, end), false, '被移除的点不再活跃');
    equal(bridgeConnections(), [1, 1, 1, 0], '它上面的连接消失了，其他连接还在');
    equal([view.objectAlive(BRIDGE), view.objectPoints(BRIDGE)], [true, [21, 22, 23, 24]], '桥还在，剩四个点');
    equal(view.objectCount, debugScene.objects.length, '没有产生新物体');
    view.raycast(1.7, 20, 5.5, 0, -1, 0, 100, hit);
    equal(hit.body, GROUND, '移除后，同一条射线穿过原来的位置打到地面');
    destroySim(sim);
  });

  test('移除点：物体的点一个个删光之后，物体随之消失', () => {
    const sim = newScene();
    const view = viewOf(sim);
    const total = view.liveObjectCount;
    const seen: string[] = [];
    let step = 0;
    registerRule(sim, {
      name: 'burn-out',
      step(ctx) {
        step++;
        if (step === 1) ctx.requestRemoval(TORCH_TAIL);
        if (step === 2) ctx.requestRemoval(TORCH_HEAD);
      },
    });
    const record = (): void => {
      seen.push(`alive=${view.objectAlive(TORCH)} points=[${view.objectPoints(TORCH)}] live=${view.liveObjectCount - total} events=${view.events.map((event) => event.kind)}`);
      clearEvents(sim);
    };
    stepN(sim, 6);
    record();
    stepN(sim, 6);
    record();
    destroySim(sim);
    equal(seen, [
      `alive=true points=[${TORCH_HEAD}] live=0 events=${POINT_REMOVED}`,
      `alive=false points=[] live=-1 events=${POINT_REMOVED},${OBJECT_REMOVED}`,
    ], '两个规律步之后各自的情况');
  });

  function splitSpinningBody() {
    // 一个十字形的物体，悬在空中自由下落（没有地面）。点 2 在中心，三条臂：
    //   +x 方向：点 3、点 0（0 在最外面）    +y 方向：点 1    -x 方向：点 4、点 5
    // 移除中心后分成三块：{0, 3}、{1}、{4, 5}。连接故意不按顺序写，结果不应该受影响。
    const sim = sceneWith([{
      position: [0, 50, 0],
      points: [
        { shape: UNIT_BOX, position: [2, 0, 0], material: MaterialId.wood },
        { shape: UNIT_BOX, position: [0, 1, 0], material: MaterialId.wood },
        { shape: UNIT_BOX, position: [0, 0, 0], material: MaterialId.wood },
        { shape: UNIT_BOX, position: [1, 0, 0], material: MaterialId.wood },
        { shape: UNIT_BOX, position: [-1, 0, 0], material: MaterialId.wood },
        { shape: UNIT_BOX, position: [-2, 0, 0], material: MaterialId.wood },
      ],
      connections: [[4, 5], [2, 4], [1, 2], [3, 0], [2, 3]],
    }]);
    // 偏心推一把，让它一边飞一边转
    enqueueCommand(sim, { type: 'impulse', object: 0, ix: 4, iy: 6, iz: 2, px: 2, py: 50.4, pz: 0.3 });

    const before = new Array<number>(9).fill(0); // 拆分前的重心、线速度、角速度
    const centerPosition = [0, 0, 0];
    registerRule(sim, {
      name: 'cut',
      step(ctx) {
        if (ctx.tick !== 6) return;
        sim.physics.readMotion(0, before);
        ctx.position(2, centerPosition);
        ctx.requestRemoval(2);
      },
    });
    stepN(sim, 6);

    return { sim, before, centerPosition };
  }

  test('拆分：按各块最小点编号分配物体、更新归属并依次发出事件', () => {
    const { sim } = splitSpinningBody();
    const view = viewOf(sim);
    equal([view.objectCount, view.liveObjectCount], [3, 3], '物体数');
    equal([view.objectPoints(0), view.objectPoints(1), view.objectPoints(2)], [[0, 3], [1], [4, 5]], '三个物体各自的点');
    equal(Array.from(sim.points.object.subarray(0, 6)), [0, 1, 0, 0, 2, 2], '每个点的归属（点 2 已移除，归属保持原样）');
    equal(view.events.map((event) => `${event.kind} object=${event.object} point=${event.point} other=${event.other}`), [
      `${POINT_REMOVED} object=0 point=2 other=-1`,
      `${OBJECT_SPLIT} object=1 point=1 other=0`,
      `${OBJECT_SPLIT} object=2 point=4 other=0`,
    ], '事件');

    destroySim(sim);
  });

  test('拆分：各块继承姿态和运动，线速度按新重心换算', () => {
    const { sim, before, centerPosition } = splitSpinningBody();
    const view = viewOf(sim);
    // 新物体的位置和朝向与原物体相同
    const t = view.transforms;
    let poseError = 0;
    for (const object of [1, 2]) {
      for (let i = 0; i < TRANSFORM_STRIDE; i++) poseError = Math.max(poseError, Math.abs(t[object * TRANSFORM_STRIDE + i]! - t[i]!));
    }
    equal(poseError < 1e-6, true, `新物体的位置和朝向应与原物体相同（最大差 ${poseError}）`);

    // 每一块的运动
    const v0 = before.slice(3, 6);
    const w = before.slice(6, 9);
    const speed = Math.sqrt(w[0]! ** 2 + w[1]! ** 2 + w[2]! ** 2);
    equal(speed > 0.5, true, `拆分前物体应该在转（角速度大小 ${speed}）`);
    // 刚体上离重心 d 处的速度 = v0 + ω × d
    const velocityAt = (position: readonly number[]): number[] => {
      const d = [position[0]! - before[0]!, position[1]! - before[1]!, position[2]! - before[2]!];
      return [
        v0[0]! + (w[1]! * d[2]! - w[2]! * d[1]!),
        v0[1]! + (w[2]! * d[0]! - w[0]! * d[2]!),
        v0[2]! + (w[0]! * d[1]! - w[1]! * d[0]!),
      ];
    };
    const pieces = [{ object: 0, points: [0, 3] }, { object: 1, points: [1] }, { object: 2, points: [4, 5] }];
    const momentum = [0, 0, 0];
    for (const piece of pieces) {
      const after = new Array<number>(9).fill(0);
      sim.physics.readMotion(piece.object, after);
      // 每个点都是同样大小的方块，所以一块的重心就是它各点位置的平均
      const expectedCom = [0, 0, 0];
      const position = [0, 0, 0];
      for (const point of piece.points) {
        view.pointPosition(point, position);
        for (let i = 0; i < 3; i++) expectedCom[i]! += position[i]! / piece.points.length;
      }
      const comError = distance(after.slice(0, 3), expectedCom);
      equal(comError < 1e-4, true, `物体 ${piece.object} 的重心应是它各点的中心（误差 ${comError}）`);
      equal(after.slice(6, 9), w, `物体 ${piece.object} 的角速度和拆分前相同`);
      const velocityError = distance(after.slice(3, 6), velocityAt(expectedCom));
      equal(velocityError < 1e-4, true, `物体 ${piece.object} 的线速度应是原物体在它重心处的速度（误差 ${velocityError}）`);
      equal(distance(after.slice(3, 6), v0) > 0.3, true, `物体 ${piece.object} 的线速度应该和拆分前的不同（重心不在原处）`);
      for (let i = 0; i < 3; i++) momentum[i]! += piece.points.length * after[3 + i]!;
    }
    // 动量守恒：每个方块质量为 1。三块的动量加上被移除的那一块带走的动量，等于拆分前的总动量。
    const carried = velocityAt(centerPosition);
    const momentumError = distance(momentum.map((m, i) => m + carried[i]!), v0.map((v) => v * 6));
    equal(momentumError < 1e-3, true, `拆分前后动量应该守恒（误差 ${momentumError}）`);

    // 之后各走各的
    stepN(sim, 60);
    const p1 = [0, 0, 0];
    const p4 = [0, 0, 0];
    view.pointPosition(1, p1);
    view.pointPosition(4, p4);
    // 拆分前点 1 和点 4 相距 √2
    equal(distance(p1, p4) > 2, true, `一秒后，原本相邻的两块应该已经分开（相距 ${distance(p1, p4)}）`);
    destroySim(sim);
  });

  test('哈希：连接和点的各项状态都能单独影响结果', () => {
    const sim = newScene();
    // 整数部分相同的小数也要能区分。直接改字段，避免同时改变活跃标记。
    const floats = [0, 1, 2] as const;
    for (const key of floats) sim.points.attributes[key]![TORCH_HEAD] = 0.25;
    const original = hashState(sim);
    const edge = sim.connections.count - 2; // 桥上的 23–24
    function check(field: { [index: number]: number }, index: number, value: number, name: string) {
      const previous = field[index]!;
      field[index] = value;
      equal(hashState(sim) !== original, true, name);
      field[index] = previous;
    }
    check(sim.connections.alive, edge, 0, '连接存活');
    check(sim.connections.a, edge, 21, '连接起点');
    check(sim.connections.b, edge, 25, '连接终点');
    check(sim.points.object, TORCH_HEAD, BRIDGE, '点的归属');
    check(sim.points.alive, TORCH_HEAD, 0, '点的存活');
    check(sim.points.material, TORCH_HEAD, MaterialId.iron, '材料');
    check(sim.points.tags[0]!, TORCH_HEAD, 1, '燃烧');
    for (const key of floats) check(sim.points.attributes[key]!, TORCH_HEAD, 0.75, key + ' 的小数部分');
    activate(sim.active, TORCH_HEAD);
    equal(hashState(sim) !== original, true, '点的活跃标记');
    deactivate(sim.active, TORCH_HEAD);
    equal(hashState(sim), original, '恢复成员资格后哈希复原，不受待整理的列表影响');
    destroySim(sim);
  });

  test('哈希：姿态相同时，固定标记、重心、线速度和角速度都能单独区分', () => {
    // 只比较物理层，避免点的几何哈希掩盖重心遗漏。全程不步进，姿态保持不变。
    function initialHash(desc: ObjectDesc, motion?: number[]): number {
      const sim = sceneWith([desc]);
      if (motion) sim.physics.inheritMotion(0, motion);
      const hash = hashPhysics(sim);
      destroySim(sim);
      return hash;
    }
    const rest = initialHash(UNIT_BODY);
    equal(initialHash({ ...UNIT_BODY, fixed: true }) !== rest, true, '固定标记');
    for (let axis = 0; axis < 3; axis++) {
      const position: [number, number, number] = [0, 0, 0];
      position[axis] = 1;
      const offset = { ...UNIT_BODY, points: [{ ...UNIT_POINT, position }] };
      equal(initialHash(offset) !== rest, true, '重心 ' + 'xyz'[axis]);
      equal(initialHash(UNIT_BODY, [0, 0, 0, ...position, 0, 0, 0]) !== rest, true, '线速度 ' + 'xyz'[axis]);
      equal(initialHash(UNIT_BODY, [0, 0, 0, 0, 0, 0, ...position]) !== rest, true, '角速度 ' + 'xyz'[axis]);
    }
  });

  test('休眠：冲量唤醒静止刚体，恢复原速度后仍能从哈希区分休眠状态', () => {
    const sim = sceneWith([
      { fixed: true, position: [0, -0.5, 0], points: [{ ...UNIT_POINT, shape: { ...UNIT_BOX, hx: 5, hz: 5 } }] },
      { ...UNIT_BODY, position: [0, 0.5, 0] },
    ]);
    const physics = sim.physics;
    try {
      stepN(sim, 120); // 留出足够时间让方块在地面上休眠，不依赖具体在哪一步入睡。
      const asleep = hashState(sim);
      const pose = sim.transforms.slice();
      const before = new Float32Array(9);
      physics.readMotion(1, before);
      equal(Array.from(before.subarray(3)), [0, 0, 0, 0, 0, 0], '方块已静止');

      // 在重心施加等大反向冲量，中间不步进。只有第一次会唤醒方块。
      function applyPair(): number {
        for (const ix of [1, -1]) physics.applyImpulseAtPoint(1, ix, 0, 0, before[0]!, before[1]!, before[2]!);
        physics.readTransforms(sim.transforms);
        const after = new Float32Array(9);
        physics.readMotion(1, after);
        equal(new Uint32Array(sim.transforms.buffer), new Uint32Array(pose.buffer), '姿态逐位相同');
        equal(new Uint32Array(after.buffer), new Uint32Array(before.buffer), '重心和速度逐位相同');
        return hashState(sim);
      }
      const awake = applyPair();
      equal(awake !== asleep, true, '唤醒后哈希改变');
      equal(applyPair(), awake, '对已清醒的方块重复同一操作，哈希不变');
    } finally {
      destroySim(sim);
    }
  });

  test('哈希：运行中生成的点按形状、尺寸和局部变换区分', () => {
    function afterSpawn(point: PointDesc) {
      const sim = sceneWith([]);
      enqueueCommand(sim, { type: 'spawn', desc: { ...UNIT_BODY, fixed: true, points: [point] } });
      stepSim(sim);
      // 偏移也会改变重心，单看整个世界的哈希会掩盖点的几何遗漏。
      const hashes = { points: hashPoints(HASH_SEED, sim.points), world: hashState(sim) };
      destroySim(sim);
      return hashes;
    }
    const sphere = { kind: 'sphere', radius: 0.5 } as const;
    for (const shape of [UNIT_BOX, sphere]) {
      const point = { ...UNIT_POINT, shape, rotation: [0.5, 0.5, 0.5, 0.5] } as const;
      const original = afterSpawn(point);
      function check(change: Partial<PointDesc>, name: string) {
        const next = afterSpawn({ ...point, ...change });
        equal(next.points !== original.points, true, shape.kind + ' 点哈希：' + name);
        equal(next.world !== original.world, true, shape.kind + ' 世界哈希：' + name);
      }
      if (shape.kind === 'box') {
        check({ shape: sphere }, '形状');
        for (const key of ['hx', 'hy', 'hz'] as const) check({ shape: { ...shape, [key]: 1 } }, key);
      } else {
        check({ shape: { ...shape, radius: 1 } }, '半径');
      }
      for (let axis = 0; axis < 3; axis++) {
        const position: [number, number, number] = [0, 0, 0];
        position[axis] = 1;
        check({ position }, '局部位置 ' + 'xyz'[axis]);
      }
      // 仅翻转一个分量的符号，四元数仍为单位长度。
      for (let axis = 0; axis < 4; axis++) {
        const rotation: [number, number, number, number] = [...point.rotation];
        rotation[axis] = -0.5;
        check({ rotation }, '局部朝向 ' + 'xyzw'[axis]);
      }
    }
  });

  test('点的朝向：碰撞形状按点自己的朝向摆放', () => {
    // 一根细长的杆（沿 x 方向长 2），固定在原点。水平射线在 y = 0.8 的高度从左边打过来：
    // 杆不转时够不着；杆绕 z 轴转 73.7 度（四元数 [0, 0, 0.6, 0.8]）后几乎竖起来，射线打得到。
    const rod: ShapeDesc = { kind: 'box', hx: 1, hy: 0.1, hz: 0.1 };
    const hit = { body: -1, distance: 0 };
    const results: boolean[] = [];
    for (const rotation of [undefined, [0, 0, 0.6, 0.8] as const]) {
      const sim = sceneWith([{ position: [0, 0, 0], fixed: true, points: [{ shape: rod, position: [0, 0, 0], rotation, material: MaterialId.iron }] }]);
      stepN(sim, 1);
      results.push(viewOf(sim).raycast(-5, 0.8, 0, 1, 0, 0, 100, hit));
      destroySim(sim);
    }
    equal(results, [false, true], '不转 / 转过之后，射线是否命中');
  });

  test('生成：定义有问题的物体会报错，而且不会留下半个物体', () => {
    const point = UNIT_POINT;
    const bad: Record<string, ObjectDesc> = {
      没有点: { position: [0, 0, 0], points: [] },
      未知的材料: { position: [0, 0, 0], points: [{ ...point, material: MATERIALS.length }] },
      连接引用了不存在的点: { position: [0, 0, 0], points: [point, point], connections: [[0, 2]] },
      点和自己相连: { position: [0, 0, 0], points: [point, point], connections: [[0, 1], [1, 1]] },
      连接重复: { position: [0, 0, 0], points: [point, point], connections: [[0, 1], [1, 0]] },
      没有连成一片: { position: [0, 0, 0], points: [point, point, point], connections: [[0, 1]] },
    };
    for (const [name, desc] of Object.entries(bad)) {
      const sim = createSim(definitions);
      let rejected = false;
      try {
        loadScene(sim, { name: 'bad', bounds: { min: [-1, -1, -1], max: [1, 1, 1] }, objects: [desc] });
      } catch {
        rejected = true;
      }
      equal([rejected, sim.objectCount, sim.points.count, sim.connections.count], [true, 0, 0, 0], `${name}：是否报错，以及报错后的物体数、点数、连接数`);
      destroySim(sim);
    }
  });

  // ------------------------------------------------------------------ 改材料

  test('改材料：属性随之变化，点被激活；改成相同的材料不算变化，未知编号会报错', () => {
    const sim = newScene();
    const view = viewOf(sim);
    const head = TORCH_HEAD; // 木
    const seen: number[][] = [];
    const flammability: number[] = [];
    let unknownRejected = false;
    let step = 0;
    registerRule(sim, {
      name: 'material',
      step(ctx) {
        step++;
        seen.push(visited(ctx));
        if (step === 1) {
          flammability.push(ctx.defaults(head)[3]!);
          ctx.setMaterial(head, MaterialId.iron);
          flammability.push(ctx.defaults(head)[3]!);
          ctx.setMaterial(TORCH_TAIL, MaterialId.iron); // 火炬柄本来就是铁
          try {
            ctx.setMaterial(0, MATERIALS.length);
          } catch {
            unknownRejected = true;
          }
        }
      },
    });
    stepN(sim, 12);
    equal(flammability, [MATERIALS[MaterialId.wood]!.props.flammability, MATERIALS[MaterialId.iron]!.props.flammability], '改之前和改之后读到的可燃性');
    equal(seen, [[], [head]], '两个规律步里遍历到的点');
    equal(view.pointMaterial[head], MaterialId.iron, '只读接口里看到的材料');
    equal(unknownRejected, true, '未知的材料编号被拒绝');
    destroySim(sim);
  });

  // ---------------------------------------------------------------- 空间查询

  test('空间查询：小规模数据上和暴力算法的结果完全相同（三种桶大小）', () => {
    // 200 个点，位置用一个固定的整数序列生成，其中每 7 个有 1 个不参与查询。
    // 点数要够多，查询才会真的走分桶那条路（桶比点还多时会直接扫所有点）。
    const COUNT = 200;
    let state = 12345;
    const next = () => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
      return (state % 2000) / 100 - 10; // -10 .. 10，步长 0.01
    };
    const xs: number[] = [];
    const ys: number[] = [];
    const zs: number[] = [];
    for (let i = 0; i < COUNT; i++) {
      xs.push(next());
      ys.push(next() / 4);
      zs.push(next());
    }
    const included = (i: number) => i % 7 !== 3;
    const brute = (center: number, radius: number): number[] => {
      const result: number[] = [];
      for (let i = 0; i < COUNT; i++) {
        if (!included(i) || i === center) continue;
        const dx = xs[i]! - xs[center]!;
        const dy = ys[i]! - ys[center]!;
        const dz = zs[i]! - zs[center]!;
        if (dx * dx + dy * dy + dz * dz <= radius * radius) result.push(i);
      }
      return result;
    };

    const out = new Int32Array(COUNT);
    for (const cellSize of [0.3, 1, 7]) {
      const index = createSpatialIndex(cellSize, 8);
      reserve(index, COUNT);
      for (let i = 0; i < COUNT; i++) {
        index.x[i] = xs[i]!;
        index.y[i] = ys[i]!;
        index.z[i] = zs[i]!;
        index.included[i] = included(i) ? 1 : 0;
      }
      rebuild(index, COUNT);
      for (const radius of [0, 0.5, 1.7, 2.4, 100]) {
        for (let center = 0; center < COUNT; center++) {
          const count = queryRadius(index, xs[center]!, ys[center]!, zs[center]!, radius, center, out);
          const expected = brute(center, radius);
          equal(Array.from(out.subarray(0, count)), expected, `桶 ${cellSize}、半径 ${radius}、点 ${center}`);
        }
      }
    }

    // 0 在半径边界。分桶时先遇到负半轴的 2、3，截断前必须先按编号排序。
    for (const cellSize of [0.5, 2]) {
      const index = createSpatialIndex(cellSize);
      index.x.set([1, 0.5, -0.5, -1, 3, 4, 5, 6, 7]);
      index.included.fill(1, 0, 9);
      rebuild(index, 9); // 桶边长 0.5 时全扫，边长 2 时只有 8 个候选桶，走分桶
      const small = new Int32Array(2);
      equal(queryRadius(index, 0, 0, 0, 1, -1, small), 2, '返回实际写入的数量');
      equal(Array.from(small), [0, 1], '包括半径边界，先排序再截断');
    }
  });

  test('空间查询：规律里按真实距离找邻居，不含自己，按点编号升序', () => {
    const sim = newScene();
    const head = TORCH_HEAD;
    const tail = TORCH_TAIL;
    const near = new Int32Array(32);
    const results: number[][] = [];
    registerRule(sim, {
      name: 'nearby',
      step(ctx) {
        if (results.length > 0) return;
        // 火炬头和柄相距 0.9
        results.push(Array.from(near.subarray(0, ctx.nearby(head, 0.8, near))).filter((p) => p === tail || p === head));
        results.push(Array.from(near.subarray(0, ctx.nearby(head, 1, near))).filter((p) => p === tail || p === head));
        results.push(Array.from(near.subarray(0, ctx.nearby(tail, 100, near))));
      },
    });
    stepN(sim, 6);
    destroySim(sim);
    equal(results[0], [], '半径 0.8：够不到火炬柄');
    equal(results[1], [tail], '半径 1：能找到火炬柄，结果里没有自己');
    const others = Array.from({ length: DEBUG_SCENE_POINTS }, (_, point) => point).filter((point) => point !== tail);
    equal(results[2], others, '半径很大：除自己以外的所有点，升序');
  });

  test('空间查询：改变桶大小不影响基准场景中邻近传播的结果', () => {
    // 第一次规律步只有种子带电，第二次才开始查询邻居。确认查询确实改变了状态。
    const sim = createScenarioSim();
    const charged = () => sim.points.attributes[2]!.filter((value) => value !== 0).length;
    stepN(sim, PHYSICS_STEPS_PER_RULE_STEP);
    const seeds = charged();
    stepN(sim, PHYSICS_STEPS_PER_RULE_STEP);
    const spread = charged();
    destroySim(sim);
    equal(spread > seeds, true, '邻居也应带电');

    for (const spatialCellSize of [0.5, 7]) {
      equal(runScenario({ spatialCellSize }).checkpoints, baseline().checkpoints, '桶边长 ' + spatialCellSize);
    }
  });

  // -------------------------------------------------------------- 数据的格式

  test('材料：每种材料的格式和数值范围都正确', () => {
    const names = new Set<string>();
    MATERIALS.forEach((material, id) => {
      const where = `材料 ${id}（${material.name}）`;
      equal(typeof material.name === 'string' && material.name.length > 0, true, `${where} 的名字非空`);
      equal(names.has(material.name), false, `${where} 的名字不重复`);
      names.add(material.name);
      equal(material.debugColor.length, 3, `${where} 的颜色是三个数`);
      equal(material.debugColor.every((c) => Number.isFinite(c) && c >= 0 && c <= 1), true, `${where} 的颜色在 0 到 1 之间`);
      const values = Object.values(material.props) as unknown[];
      equal(values.length > 0, true, `${where} 有属性`);
      equal(values.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0), true, `${where} 的属性都是非负的有限数`);
      equal(Object.keys(material.props), Object.keys(MATERIALS[0]!.props), `${where} 的属性字段和第一种材料一致`);
    });
    for (const [name, id] of Object.entries(MaterialId)) {
      equal(MATERIALS[id]?.name, name, `MaterialId.${name} 指向同名的材料`);
    }
  });

  test('场景：每个场景的数据格式都正确', () => {
    for (const [name, scene] of Object.entries(SCENES)) {
      equal(scene.name, name, `场景 ${name} 的名字和对照表里的键一致`);
      equal(scene.name.length > 0, true, '场景名不是空的');
      const { min, max } = scene.bounds;
      equal(min[0] < max[0] && min[1] < max[1] && min[2] < max[2], true, `场景 ${name} 的场地范围 min < max`);
      equal(scene.objects.length > 0, true, `场景 ${name} 有物体`);
      scene.objects.forEach((object, i) => {
        const where = `场景 ${name} 的物体 ${i}`;
        const isUnit = (q: readonly number[]): boolean => Math.abs(q[0]! ** 2 + q[1]! ** 2 + q[2]! ** 2 + q[3]! ** 2 - 1) < 1e-9;
        equal(object.position.every((v) => Number.isFinite(v)), true, `${where} 的位置是有限数`);
        equal(isUnit(object.rotation ?? [0, 0, 0, 1]), true, `${where} 的旋转是单位四元数`);
        equal(object.points.length > 0, true, `${where} 至少有一个点`);
        for (const point of object.points) {
          const shape = point.shape;
          const sizes = shape.kind === 'box' ? [shape.hx, shape.hy, shape.hz] : [shape.radius];
          equal(sizes.every((v) => Number.isFinite(v) && v > 0), true, `${where} 的点的尺寸是正数`);
          equal(point.position.every((v) => Number.isFinite(v)), true, `${where} 的点的位置是有限数`);
          equal(isUnit(point.rotation ?? [0, 0, 0, 1]), true, `${where} 的点的朝向是单位四元数`);
          equal(Number.isInteger(point.material) && point.material >= 0 && point.material < MATERIALS.length, true, `${where} 的点用的是已有的材料`);
        }
      });

      // 连接是否合法、每个物体是否连成一片，由 sim 在加载时检查：能加载就说明没问题
      const sim = createSim(definitions);
      let loadError = '';
      try {
        loadScene(sim, scene);
      } catch (error) {
        loadError = error instanceof Error ? error.message : String(error);
      }
      equal(loadError, '', `场景 ${name} 能加载`);
      equal(
        [sim.objectCount, sim.points.count],
        [scene.objects.length, scene.objects.reduce((sum, object) => sum + object.points.length, 0)],
        `场景 ${name} 加载后的物体数和点数`,
      );
      destroySim(sim);
    }
  });


  return results;
}
