// 无头回归检查，使用正式构建的核心、JSONC 和 three，无需 WebGL 上下文。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileProject, generateTypes, readProject } from '@ningine/compiler';
import { compileCatalog } from './content.mjs';
import { buildHeadless, here } from './engine.mjs';

const sources = readProject(join(here, 'data'));
const { project } = compileCatalog();
assert.equal(readFileSync(join(here, 'src/core/names.generated.ts'), 'utf8'), generateTypes(project));
const { wasm, module: api } = await buildHeadless('session', {
  stdin: { resolveDir: join(here, 'src'), contents: `
    export { Scene, BoxGeometry, MeshBasicMaterial, Matrix4 } from 'three';
    export { PointBatch } from '@ningine/renderer-three';
    export { motionData, progress, actionClock } from '@ningine/presets/behaviors';
    export { StateTexture } from './render/state';
    export { Overlay } from './render/overlay';
    export { Creatures } from './render/creatures';
    export { present } from './present';
    export { TOOL_ORDER } from './catalog';
    export { THEMES } from './render/themes';
    export { Terrain } from './render/terrain';
    export { initPhysics, PHYSICS_STEPS_PER_RULE_STEP } from '@ningine/core';
    export { Defs } from './core/defs';
    export { Session } from './game/session';
    export { buildLevel, LEVELS } from './levels';
  ` },
});
const {
  Scene, StateTexture, Terrain, Overlay, TOOL_ORDER, initPhysics, PHYSICS_STEPS_PER_RULE_STEP: ruleStep,
  Defs, Session, buildLevel, LEVELS,
} = api;
// 在 WASM 初始化前用独立数据源喂两帧，验证可见姿态、增量状态与换绑时的资源所有权。
{
  const scene = new Scene(), texture = new StateTexture(1);
  const actors = new api.Creatures(scene, { uState: { value: texture.texture }, uTime: { value: 0 } });
  let brightness = 10, detached = 0;
  const pending = new Set([0]);
  const picture = {
    tick: 1, pointCount: 1, pointAlive: [1], alpha: 0.5, previousTransforms: [0, 0, 0, 0, 0, 0, 1],
    view: { transforms: [2, 0, 0, 0, 0, 0, 1], transformStride: 7 },
    changes: () => ({ pending, dispose() { detached++; } }),
    surface: (_, bytes, offset) => { bytes[offset] = brightness; },
    deep: () => false,
    actors: draw => draw('slime', 0, 0, 'hop', 0, 0, 0, 0.32, -10, 10, 10),
  };
  try {
    texture.bind(picture);
    actors.update(picture, 0, texture.hit);
    const body = scene.children.find(mesh => mesh.count === 1);
    assert.equal(body.instanceMatrix.array[12], 1);
    assert.equal(texture.texture.image.data[0], 10);
    brightness = 20;
    picture.view.transforms[0] = 6;
    pending.add(0);
    texture.update(picture, 0.1);
    actors.update(picture, 0.1, texture.hit);
    assert.equal(body.instanceMatrix.array[12], 3);
    assert.equal(texture.texture.image.data[0], 20);
    texture.bind({ ...picture, changes: () => ({ pending: new Set(), dispose() { detached++; } }) });
    assert.equal(detached, 1);
    assert.equal(texture.texture.image.data[0], 0);
  } finally {
    actors.dispose();
    texture.dispose();
  }
  assert.equal(detached, 2);
  assert.equal(scene.children.length, 0);
}
console.log('独立画面数据源、插值与换绑释放通过');
await initPhysics(async imports => (await WebAssembly.instantiate(readFileSync(wasm), imports)).instance.exports);
// 动态扩容后仍保留矩阵、点编号和每实例数据，下一帧能清空。
{
  const scene = new Scene(), geometry = new api.BoxGeometry(), material = new api.MeshBasicMaterial();
  const batch = new api.PointBatch(scene, geometry, material, { attribute: 'aSeed', size: 1, capacity: 1 });
  try {
    batch.add(new api.Matrix4().makeTranslation(3, 0, 0), 7, 0.5);
    batch.add(new api.Matrix4(), 8, 0.25);
    batch.finish();
    assert.equal(scene.children.length, 1);
    const [mesh] = scene.children;
    assert.equal(mesh.count, 2);
    assert.equal(mesh.instanceMatrix.array[12], 3);
    assert.deepEqual([...mesh.geometry.attributes.aPoint.array], [7, 8]);
    assert.deepEqual([...mesh.geometry.attributes.aSeed.array], [0.5, 0.25]);
    batch.finish();
    assert.equal(mesh.count, 0);
  } finally {
    batch.dispose();
    geometry.dispose();
    material.dispose();
  }
  assert.equal(scene.children.length, 0);
}
const defs = new Defs(project);
const level = buildLevel(defs, LEVELS[0]);
const rift = level.rifts.find(r => !r.air);
const keg = { tool: 'keg', x: rift.x, y: rift.y, z: rift.z, yaw: 0 };
const wall = { ...keg, tool: 'wall', x: keg.x + 2 };

// 只改 JSONC 的作用距离和电量。预览与连线跟随真实规律，排除本来就带电和超出范围的点。
const shock = join(here, 'data/modifiers/shock.jsonc');
const tuned = new Defs(compileProject({ ...sources, [shock]: sources[shock]
  .replace('"radius": 3.2', '"radius": 2').replace('"value": 90', '"value": 45') }));
const discharge = new Session(tuned, buildLevel(tuned, LEVELS[0]));
const ranges = api.present(discharge);
try {
  for (const tool of TOOL_ORDER) assert.ok(ranges.range(tool) > 0);
  assert.equal(ranges.range('tesla'), 2);
  assert.equal(ranges.range('pad'), 4.2);
  const arcs = [];
  discharge.on(e => { if (e.type === 'arc') arcs.push(e); });
  const y = keg.y + 12;
  discharge.driver.spawn(discharge.prefab('Lightning', [keg.x, y, keg.z]));
  for (const [dx, Charge] of [[1.6, 0], [-1, 90], [2.5, 0]]) {
    discharge.spawnEnemy('slime', [keg.x + dx, y, keg.z], { attrs: { Charge } });
  }
  // 近处的湿目标由 Spread 覆盖 Arc 的写入，最终带电但没有 Arc 连线。
  discharge.spawnEnemy('slime', [keg.x, y, keg.z + 1]);
  while (discharge.tick < ruleStep) discharge.step();
  const arc = arcs.find(e => Math.abs(e.y - y) < 0.1);
  assert.equal(arc.targets.length, 1);
  assert.ok(Math.abs(arc.targets[0][0] - keg.x - 1.6) < 0.01);
  const hit = discharge.view.events.find(e => e.modifier === 'Arc');
  assert.equal(discharge.driver.attribute(hit.other, 'Charge'), 45);
  assert.equal(discharge.driver.attribute([...discharge.foes.keys()].at(-1), 'Charge'), 75);
} finally {
  discharge.destroy();
}
console.log('装置预览、放电来源和命中目标通过');

// 测试用全量查询校验事件维护的集合，包含物体顺序。
function checkObjects(s) {
  const ids = Array.from({ length: s.view.objectCount }, (_, i) => i).filter(o => s.view.objectAlive(o));
  assert.deepEqual([...s.driver.liveObjects], ids);
  assert.deepEqual([...s.driver.dynamicObjects], ids.filter(o => !s.view.objectFixed(o)));
}

const planner = new Session(defs, level, { planning: true });
try {
  const clocks = planner.driver.entities.column(api.actionClock);
  planner.placeMany([keg, wall]);
  assert.deepEqual([planner.devices.size, clocks.size], [2, 1]);
  const ids = planner.view.events.filter(e => e.kind === 'object-spawned').map(e => e.object);
  assert.deepEqual(ids.map(o => planner.placementOf(o)), [0, 1]);
  planner.unplace(0);
  assert.deepEqual([planner.devices.size, clocks.size], [1, 0]);
  assert.equal(planner.placementOf(ids[1]), 0);
  planner.setPlan([keg]);
  assert.equal(planner.view.objectAlive(ids[1]), false);
  planner.setPlan([{ ...keg, tool: 'water' }]);
  const spring = [...planner.springs()];
  assert.deepEqual(spring.map(p => planner.materialAt(p)), ['SpringWater']);
  planner.unplace(0);
  assert.deepEqual([...planner.springs()], []);
  assert.equal(planner.driver.entities.part(spring[0]), undefined);
  assert.equal(planner.devices.size, 0);
  checkObjects(planner);
} finally {
  planner.destroy();
}

// 预览与提交共用落点。库存耗尽、沙盘变化和短拖动不得沿用之前的有效结果。
const sandbox = new Session(defs, { ...level, spec: { ...level.spec, kit: { wall: 2, pad: 1, gust: 1, keg: 1 } } }, { planning: true });
const overlay = new Overlay(new Scene(), api.present(sandbox));
try {
  const from = { x: 5.5, z: 6.5, y: sandbox.groundAt(5.5, 6.5) };
  for (const [tool, dx, count, yaw] of [['keg', 0, 1, 0], ['wall', 3, 2, Math.PI / 2],
      ['pad', 0.1, 1, -1], ['gust', 2, 1, Math.PI / 2]]) {
    const input = { tool, from, at: { ...from, x: from.x + dx }, yaw: ['pad', 'gust'].includes(tool) ? -1 : 0 };
    const result = sandbox.preview(input);
    overlay.preview(result);
    assert.equal(result.placements.length, count);
    assert.equal(result.placements[0].yaw, yaw);
    if (tool === 'wall') {
      assert.equal(result.blocked.length, 2);
      assert.equal(overlay.wall.children.filter(m => m.material === overlay.badMat).length, 2);
    } else assert.equal(overlay.ghost.rotation.y, yaw);
    assert.equal(sandbox.preview(structuredClone(input)), result);
    sandbox.placeMany(result.placements);
    assert.deepEqual(sandbox.placements, result.placements);
    assert.equal(sandbox.remaining(tool), 0);
    assert.equal(sandbox.preview(input).placements.length, 0);
    sandbox.setPlan([]);
    assert.equal(sandbox.preview(input).placements.length, count);
  }
  const close = sandbox.preview({ tool: 'wall', from, at: { ...from, x: from.x + 0.6 } });
  assert.deepEqual([close.placements.length, close.blocked.length], [1, 1]);
  assert.equal(sandbox.preview({ tool: 'keg', at: rift }).placements.length, 0);
} finally {
  overlay.dispose();
  sandbox.destroy();
}
console.log('单点、库存、拖墙间距、定向与布置预览通过');

// 让敌群触发火药桶，验证物体身份、规律点火、移除和逐步回放。
const plan = [keg];
const live = new Session(defs, level, { plan });
const state = new StateTexture(1);
try {
  const picture = api.present(live);
  state.bind(picture);
  const version = state.texture.version;
  state.update(picture, 0);
  assert.equal(state.texture.version, version);
  for (const [dx, dz] of [[1, 0], [0, 1], [0, -1]]) {
    live.spawnEnemy('slime', [keg.x + dx, keg.y + 0.4, keg.z + dz]);
  }
  live.step();
  const [point] = live.devices.keys();
  const object = live.view.pointObject[point];
  while (live.tick < ruleStep) live.step();
  state.update(picture, 0);
  assert.equal(state.texture.image.data[point * 8], 0);
  live.step();
  state.update(picture, 0);
  assert.equal(state.texture.image.data[point * 8], 204); // 700 度已写入，尚未执行 Ignite
  assert.equal(state.texture.image.data[point * 8 + 1], 0);
  while (live.tick < 2 * ruleStep) live.step();
  const writes = live.driver.log.commands.filter(e => e.command.type === 'setAttribute');
  assert.deepEqual(writes.map(e => e.command), [{ type: 'setAttribute', point, attribute: defs.attr.Temperature, value: 700 }]);
  assert.equal(live.view.hasTag(point, defs.tag.Burning), true);
  assert.equal(live.view.pointObject[point], object);
  assert.ok(live.burning.has(point));
  // 跳过多帧再刷新，游戏侧清空的变化仍应写入状态纹理。
  state.hit.set(point, 1);
  state.update(picture, 0);
  const bytes = state.texture.image.data;
  assert.equal(bytes[point * 8 + 1], 255);
  assert.equal(bytes[point * 8 + 6], 255);
  state.update(picture, 0.3);
  assert.equal(bytes[point * 8 + 6], 0);
  while (live.tick < 300) live.step();
  assert.equal(live.view.pointAlive[point], 0);
  // 退场同步删除活动状态，结算与回放仍使用开战时的完整布置。
  assert.equal(live.devices.size, 0);
  assert.equal(live.driver.entities.column(api.actionClock).size, 0);
  assert.deepEqual([live.placements.length, live.stats.devices], [1, 1]);
  assert.ok(live.stats.explosions > 0);
  checkObjects(live);
  assert.ok(!live.burning.has(point));
  state.update(picture, 0);
  assert.equal(state.texture.image.data[point * 8 + 7], 0);
  const copy = new Session(defs, level, { plan, replay: JSON.parse(JSON.stringify(live.driver.log)) });
  try {
    const replayPicture = api.present(copy);
    state.bind(replayPicture);
    while (copy.tick < live.tick) copy.step();
    state.update(replayPicture, 0);
    const full = new StateTexture(1);
    full.bind(replayPicture);
    const end = copy.view.pointCount * 8;
    assert.deepEqual(state.texture.image.data.subarray(0, end), full.texture.image.data.subarray(0, end));
    full.dispose();
    assert.equal(copy.driver.hash(), live.driver.hash());
    assert.deepEqual(copy.stats, live.stats);
  } finally {
    copy.destroy();
  }
} finally {
  state.dispose();
  live.destroy();
}
console.log('布置与撤销、原地点火、逐步回放通过');

// 弩塔射程按水平距离计算。高处目标在射程球外，另一个更近的目标超出高度限制。
const tower = new Session(defs, level, { plan: [{ ...keg, tool: 'ballista' }] });
try {
  tower.step();
  const center = [0, 0, 0];
  const [{ head, point }] = tower.devices.values();
  tower.view.pointPosition(head, center);
  const [x, y, z] = center;
  const range = tower.view.attribute(point, defs.attr.TriggerRadius);
  tower.spawnEnemy('slime', [x + 1, y + 8, z]);
  tower.spawnEnemy('slime', [x + range - 0.1, y + 7, z]);
  const shots = [];
  tower.on(e => { if (e.type === 'shot') shots.push(e); });
  tower.step();
  tower.step();
  assert.equal(shots.length, 1);
  assert.ok(Math.abs(shots[0].tx - x - range + 0.1) < 0.01);
} finally {
  tower.destroy();
}
console.log('空间候选、水平射程与高度限制通过');

// 动态属性、按名字绑定的翅膀、主体消失后的物体拆分。
const battle = new Session(defs, level);
try {
  battle.spawnEnemy('wyvern', [keg.x, keg.y + 8, keg.z]);
  battle.step();
  const [foe] = battle.foes.values();
  assert.equal(battle.view.events.find(e => e.kind === 'object-spawned').label, 'wyvern');
  assert.equal(foe.kind, 'wyvern');
  const poses = battle.driver.entities.column(api.motionData), paths = battle.driver.entities.column(api.progress);
  assert.equal(poses.get(foe.core), foe.pose);
  assert.equal(paths.size, 1);
  const pts = battle.view.objectPoints(foe.pose.object);
  const { body, wingL, wingR } = defs.parts('Wyvern');
  assert.deepEqual([foe.core, ...foe.wings], [pts[body], pts[wingL], pts[wingR]]);
  const write = (attribute, value) => battle.driver.command({ type: 'setAttribute', point: foe.core, attribute, value });
  write(defs.attr.Health, 80);
  write(defs.attr.Speed, 0.5);
  while (battle.tick < ruleStep) battle.step();
  assert.deepEqual([foe.hp, foe.pose.speed, foe.hit], [80, 0.5, ruleStep]);
  write(defs.attr.Health, 0);
  while (battle.tick < 2 * ruleStep) battle.step();
  assert.ok(battle.view.events.some(e => e.kind === 'object-split'));
  assert.deepEqual([battle.foes.size, poses.size, paths.size], [0, 0, 0]);
  for (const o of battle.driver.liveObjects) assert.ok(!battle.view.objectPoints(o).some(battle.isFoeCore));
  checkObjects(battle);
} finally {
  battle.destroy();
}
console.log('部位绑定、属性通知与拆分通过');

// 在心核两侧各生成一只史莱姆。外侧的一只死于生命耗尽，不应归为吞噬。
const edge = new Session(defs, level);
try {
  const center = [0, 0, 0];
  edge.view.pointPosition(edge.heartPoint, center);
  const radius = defs.radius('Devour');
  const deaths = [];
  edge.on(e => { if (e.type === 'devoured' || e.type === 'kill') deaths.push(e.type); });
  const [x, y, z] = center;
  edge.spawnEnemy('slime', [x - radius + 0.1, y, z]);
  edge.spawnEnemy('slime', [x + radius + 0.1, y, z], { attrs: { Health: 0 } });
  while (edge.tick < ruleStep) edge.step();
  assert.deepEqual(deaths, ['devoured', 'kill']);
  assert.equal(edge.stats.kills, 1);
  // 同帧同种兵有各自的 object 和 points。
  const { log: replay } = edge.driver.captureReplay();
  const copy = new Session(defs, level, { replay });
  try {
    const events = [];
    copy.on(e => { if (e.kind) events.push([e.type, e.kind]); });
    while (copy.tick < edge.tick) copy.step();
    assert.deepEqual(events, ['spawn', 'spawn', ...deaths].map(type => [type, 'slime']));
    assert.equal(copy.driver.hash(), edge.driver.hash());
  } finally { copy.destroy(); }
} finally {
  edge.destroy();
}
console.log('心核吞噬与击杀边界通过');

// 同关换局时，恢复上一局已经移除的地形柱。
function terrainFor(level) {
  const index = new Map(Object.keys(api.THEMES[level.spec.id].layers).map((name, i) => [name, i]));
  return new Terrain(level, { index }, new Scene(), {});
}
const terrain = terrainFor(level);
const fresh = new Session(defs, level);
const damaged = new Session(defs, level);
try {
  const col = level.columns.find(c => c && c.basePoint >= 0);
  const count = () => [...terrain.meshes.values()].reduce((sum, m) => sum + m.geometry.attributes.position.count, 0);
  const initial = count();
  damaged.on(e => { if (e.type === 'removed') terrain.removed(e.point); });
  damaged.driver.command({ type: 'remove', object: damaged.view.pointObject[col.basePoint] });
  damaged.step();
  terrain.sync(damaged.view);
  assert.notEqual(count(), initial);
  terrain.bind(fresh.view);
  assert.equal(count(), initial);
} finally {
  terrain.dispose();
  fresh.destroy();
  damaged.destroy();
}
console.log('地形移除与换局恢复通过');

// 改变表现层的采样次数，模拟命令和物理状态必须保持一致。
const baseline = new Session(defs, level);
const noisy = new Session(defs, level);
try {
  for (let i = 0; i < 300; i++) {
    noisy.visualRng.next();
    baseline.step();
    noisy.step();
  }
  assert.ok(baseline.foes.size > 0);
  assert.deepEqual(baseline.driver.log, noisy.driver.log);
  assert.equal(baseline.driver.hash(), noisy.driver.hash());
} finally {
  baseline.destroy();
  assert.deepEqual([baseline.foes.size, baseline.burning.size, baseline.charged.size], [0, 0, 0]);
  assert.ok(noisy.foes.size > 0);
  noisy.destroy();
}
console.log('表现随机数隔离通过');

// 两种树的形状都沿局部 Y 轴排列。检查各部位高度区间和相邻树的树冠。
for (const name of ['Tree', 'Pine']) {
  const parts = defs.points(name).map(({ position: [, y], shape }) => {
    const h = shape.kind === 'sphere' ? shape.radius : shape.hy;
    return [y - h, y + h];
  }).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < parts.length; i++) assert.ok(parts[i][0] >= parts[i - 1][1] - 1e-6, name);
}
for (const spec of LEVELS) {
  const built = buildLevel(defs, spec);
  terrainFor(built).dispose();
  const trees = built.scene.objects.filter(o => o.points.some(p => defs.materialName(p.material) === 'Root'));
  const crown = o => Math.max(...o.points.map(({ shape }) => shape.radius ?? 0));
  trees.forEach((a, i) => {
    for (const b of trees.slice(i + 1)) {
      const dx = a.position[0] - b.position[0], dz = a.position[2] - b.position[2];
      assert.ok(Math.hypot(dx, dz) >= crown(a) + crown(b), spec.id);
    }
  });
}
console.log('十关树木间距和部位高度通过');
