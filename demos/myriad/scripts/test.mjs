// 无头回归检查，使用正式构建的核心、JSONC 和 three，无需 WebGL 上下文。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { compileProject, generateTypes, readProject } from '@ningine/compiler';
import { buildEngine } from './engine.mjs';

const here = fileURLToPath(new URL('../', import.meta.url));
const project = compileProject(readProject(join(here, 'data')));
assert.equal(readFileSync(join(here, 'src/core/names.generated.ts'), 'utf8'), generateTypes(project));
const { alias, wasm } = await buildEngine();
const outfile = join(here, 'dist/test/session.mjs');
await build({
  stdin: { resolveDir: join(here, 'src'), contents: `
    export { Scene } from 'three';
    export { StateTexture } from './render/state';
    export { Terrain } from './render/terrain';
    export { Overlay } from './render/overlay';
    export { TOOL_ORDER } from './game/kinds';
    export { initPhysics, PHYSICS_STEPS_PER_RULE_STEP } from '@ningine/core';
    export { Defs } from './core/defs';
    export { Session } from './game/session';
    export { buildLevel, LEVELS } from './levels';
  ` },
  nodePaths: [join(here, 'vendor/node_modules')], mainFields: ['module', 'main'],
  bundle: true, format: 'esm', platform: 'neutral', outfile, alias,
});
const {
  Scene, StateTexture, Terrain, Overlay, TOOL_ORDER, initPhysics, PHYSICS_STEPS_PER_RULE_STEP: ruleStep,
  Defs, Session, buildLevel, LEVELS,
} = await import(pathToFileURL(outfile).href);
await initPhysics(async imports => (await WebAssembly.instantiate(readFileSync(wasm), imports)).instance.exports);
const defs = new Defs(project);
const level = buildLevel(defs, LEVELS[0]);
const rift = level.rifts.find(r => !r.air);
const keg = { tool: 'keg', x: rift.x, y: rift.y, z: rift.z, yaw: 0 };
const wall = { ...keg, tool: 'wall', x: keg.x + 2 };

// 改动编译数据后，预览和电弧特效都应跟随规律。已带电、超出范围的点不连线。
const altered = structuredClone(project);
const ranges = { frost: 'Chill', tesla: 'Arc', water: 'Splash', bramble: 'Prick', ember: 'Flare' };
for (const [i, name] of Object.values(ranges).entries()) {
  const rule = altered.definitions.modifiers.find(m => m.name === name);
  rule.target.radius = i + 1;
  if (name === 'Arc') rule.effects[0].value = 45;
}
const tuned = new Defs(altered);
const discharge = new Session(tuned, buildLevel(tuned, LEVELS[0]));
const rings = new Overlay(new Scene(), discharge);
try {
  for (const tool of TOOL_ORDER) assert.ok(rings.range(tool) > 0);
  for (const [i, tool] of Object.keys(ranges).entries()) assert.equal(rings.range(tool), i + 1);
  assert.equal(rings.range('pad'), 4.2);
  const arcs = [];
  discharge.on(e => { if (e.type === 'arc') arcs.push(e); });
  const y = keg.y + 12;
  discharge.driver.spawn(discharge.prefab('Lightning', [keg.x, y, keg.z]));
  for (const [dx, Charge] of [[1, 0], [-1, 90], [2.5, 0]]) {
    discharge.spawnEnemy('slime', [keg.x + dx, y, keg.z], { attrs: { Charge } });
  }
  while (discharge.tick < ruleStep) discharge.step();
  const arc = arcs.find(e => Math.abs(e.y - y) < 0.1);
  assert.equal(arc.targets.length, 1);
  assert.ok(Math.abs(arc.targets[0][0] - keg.x - 1) < 0.01);
} finally {
  rings.dispose();
  discharge.destroy();
}
console.log('编译规律、装置范围与电弧目标通过');

// 测试用全量查询校验事件维护的集合，包含物体顺序。
function checkObjects(s) {
  const ids = Array.from({ length: s.view.objectCount }, (_, i) => i).filter(o => s.view.objectAlive(o));
  assert.deepEqual([...s.driver.liveObjects], ids);
  assert.deepEqual([...s.driver.dynamicObjects], ids.filter(o => !s.view.objectFixed(o)));
}

const planner = new Session(defs, level, { planning: true });
try {
  planner.placeMany([keg, wall]);
  const ids = planner.view.events.filter(e => e.kind === 'object-spawned').map(e => e.object);
  assert.deepEqual(ids.map(o => planner.placementOf(o)), [0, 1]);
  planner.unplace(0);
  assert.equal(planner.placementOf(ids[1]), 0);
  planner.setPlan([keg]);
  assert.equal(planner.view.objectAlive(ids[1]), false);
  planner.setPlan([{ ...keg, tool: 'water' }]);
  const spring = [...planner.springs];
  assert.deepEqual(spring.map(p => planner.materialAt(p)), ['SpringWater']);
  planner.unplace(0);
  assert.equal(planner.springs.size, 0);
  checkObjects(planner);
} finally {
  planner.destroy();
}

// 在同一块实际地形上检查单点、短拖动、瞄准、部分筑墙和库存耗尽。
const site = new Session(defs, {
  ...level, spec: { ...level.spec, kit: { wall: 2, gust: 1, keg: 1 } },
}, { planning: true });
const overlay = new Overlay(new Scene(), site);
try {
  const from = { x: 5.5, y: site.groundAt(5.5, 6.5), z: 6.5 };
  const to = { ...from, x: from.x + 3 };
  const before = site.driver.hash();
  const short = site.preview({ tool: 'gust', from, at: { ...from, x: from.x + 0.3 }, yaw: -1 });
  assert.equal(short.placements[0].yaw, -1);
  const aim = site.preview({ tool: 'gust', from, at: to });
  assert.equal(aim.placements[0].yaw, Math.PI / 2);
  overlay.preview(aim);
  assert.equal(overlay.fan.rotation.y, aim.placements[0].yaw);
  assert.equal(overlay.ghost.position.x, from.x);
  const miss = site.preview({ tool: 'keg', at: from, rayTop: -100 });
  assert.equal(miss.valid, false);
  assert.equal(miss.rejected.length, 1);
  const close = site.preview({ tool: 'wall', from, at: { ...from, x: from.x + 0.6 } });
  assert.equal(close.placements.length, 1);
  assert.equal(close.rejected.length, 1);
  const row = site.preview({ tool: 'wall', from, at: to });
  assert.equal(row.valid, true);
  assert.equal(row.placements.length, 2);
  assert.equal(row.rejected.length, 2);
  const groundAt = site.groundAt;
  site.groundAt = () => assert.fail('绘制预览不应重新查询落点');
  overlay.preview(row);
  site.groundAt = groundAt;
  assert.equal(overlay.wall.children.length, 4);
  const shown = overlay.wall.children.filter(mesh => mesh.material === overlay.ghostMat);
  assert.deepEqual(shown.map(m => [m.position.x, m.position.y, m.position.z, m.rotation.y]),
    row.placements.map(p => [p.x, p.y + 0.5, p.z, p.yaw]));
  assert.equal(site.driver.hash(), before);
  assert.equal(site.placements.length, 0);
  site.placeMany(row.placements);
  assert.deepEqual(site.placements, row.placements);
  assert.equal(site.remaining('wall'), 0);
  assert.equal(site.preview({ tool: 'wall', at: to }).valid, false);
  site.setPlan([]);
  assert.equal(site.remaining('wall'), 2);
  assert.ok(site.preview({ tool: 'wall', at: to }).valid);
  overlay.preview(null);
  assert.equal(overlay.wall.children.length, 0);
} finally {
  overlay.dispose();
  site.destroy();
}
console.log('落点与方向预览、墙体间距、库存及实际布置通过');

// 让敌群触发火药桶，验证物体身份、规律点火、移除和逐步回放。
const plan = [keg];
const live = new Session(defs, level, { plan });
const state = new StateTexture(1);
try {
  state.bind(live.driver, defs);
  const version = state.texture.version;
  state.update(live.view, defs, 0);
  assert.equal(state.texture.version, version);
  for (const [dx, dz] of [[1, 0], [0, 1], [0, -1]]) {
    live.spawnEnemy('slime', [keg.x + dx, keg.y + 0.4, keg.z + dz]);
  }
  live.step();
  const requests = live.view.events.filter(e => e.kind === 'object-spawned').map(e => e.requestId);
  assert.equal(requests[0], 0);
  assert.ok(requests.slice(1).every(id => id === requests[1] && id < 0));
  assert.equal(live.foes.size, 3);
  const point = live.devices[0].point;
  const object = live.view.pointObject[point];
  while (live.tick < ruleStep) live.step();
  state.update(live.view, defs, 0);
  assert.equal(state.texture.image.data[point * 8], 0);
  live.step();
  state.update(live.view, defs, 0);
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
  state.update(live.view, defs, 0);
  const bytes = state.texture.image.data;
  assert.equal(bytes[point * 8 + 1], 255);
  assert.equal(bytes[point * 8 + 6], 255);
  state.update(live.view, defs, 0.3);
  assert.equal(bytes[point * 8 + 6], 0);
  while (live.tick < 300) live.step();
  assert.equal(live.view.pointAlive[point], 0);
  assert.ok(live.stats.explosions > 0);
  checkObjects(live);
  assert.ok(!live.burning.has(point));
  state.update(live.view, defs, 0);
  assert.equal(state.texture.image.data[point * 8 + 7], 0);
  const copy = new Session(defs, level, { plan, replay: JSON.parse(JSON.stringify(live.driver.log)) });
  try {
    state.bind(copy.driver, defs);
    while (copy.tick < live.tick) copy.step();
    state.update(copy.view, defs, 0);
    const full = new StateTexture(1);
    full.bind(copy.driver, defs);
    const end = copy.view.pointCount * 8;
    assert.deepEqual(state.texture.image.data.subarray(0, end), full.texture.image.data.subarray(0, end));
    full.dispose();
    assert.equal(copy.driver.hash(), live.driver.hash());
    assert.deepEqual(copy.stats, live.stats);
  } finally {
    copy.destroy();
  }
  const legacy = structuredClone(live.driver.log);
  for (const { command } of legacy.commands) {
    if (command.type === 'spawn' && command.requestId < 0) delete command.requestId;
  }
  const old = new Session(defs, level, { plan, replay: legacy });
  try {
    old.step();
    assert.deepEqual([...old.foes.values()].map(f => f.kind), ['slime', 'slime', 'slime']);
    while (old.tick < live.tick) old.step();
    assert.equal(old.driver.hash(), live.driver.hash());
    assert.deepEqual(old.stats, live.stats);
  } finally {
    old.destroy();
  }
} finally {
  state.dispose();
  live.destroy();
}
console.log('布置与撤销、原地点火、新旧日志回放通过');

// 即使两种敌人使用同一份预制体，带 requestId 的生成和回放也应识别为不同种类。
const shared = structuredClone(project);
shared.prefabs.Goblin = shared.prefabs.Slime;
const sharedDefs = new Defs(shared);
const mixed = new Session(sharedDefs, level);
try {
  mixed.spawnEnemy('slime', [keg.x, keg.y + 6, keg.z]);
  mixed.spawnEnemy('goblin', [keg.x + 2, keg.y + 6, keg.z]);
  mixed.step();
  const kinds = s => [...s.foes.values()].map(f => f.kind);
  assert.deepEqual(kinds(mixed), ['slime', 'goblin']);
  const first = [...mixed.foes.values()][0];
  mixed.driver.command({ type: 'remove', object: first.object });
  mixed.step();
  assert.deepEqual(kinds(mixed), ['goblin']);
  assert.equal(mixed.view.objectAlive(first.object), false);
  const log = structuredClone(mixed.driver.log);
  log.commands[1].command.requestId -= 256; // 兼容曾将生成序号写入高位的日志
  const replay = new Session(sharedDefs, level, { replay: log });
  try {
    replay.step();
    assert.deepEqual(kinds(replay), ['slime', 'goblin']);
    replay.step();
    assert.deepEqual(kinds(replay), kinds(mixed));
  } finally {
    replay.destroy();
  }
} finally {
  mixed.destroy();
}
console.log('同材质敌人绑定与移除通过');

// 弩塔射程按水平距离计算。高处目标在射程球外，另一个更近的目标超出高度限制。
const tower = new Session(defs, level, { plan: [{ ...keg, tool: 'ballista' }] });
try {
  tower.step();
  const center = [0, 0, 0];
  const [{ head, point }] = tower.devices;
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
  const pts = battle.view.objectPoints(foe.object);
  const { body, wingL, wingR } = project.prefabs.Wyvern.parts;
  assert.deepEqual([foe.core, ...foe.wings], [pts[body], pts[wingL], pts[wingR]]);
  const write = (attribute, value) => battle.driver.command({ type: 'setAttribute', point: foe.core, attribute, value });
  write(defs.attr.Health, 80);
  write(defs.attr.Speed, 0.5);
  while (battle.tick < ruleStep) battle.step();
  assert.deepEqual([foe.hp, foe.speed, foe.hit], [80, 0.5, ruleStep]);
  write(defs.attr.Health, 0);
  while (battle.tick < 2 * ruleStep) battle.step();
  assert.ok(battle.view.events.some(e => e.kind === 'object-split'));
  assert.equal(battle.foes.size, 0);
  for (const wing of foe.wings) {
    assert.ok(!battle.view.objectPoints(battle.view.pointObject[wing]).some(battle.isFoeCore));
  }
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
  const radius = project.definitions.modifiers.find(m => m.name === 'Devour').target.radius;
  const deaths = [];
  edge.on(e => { if (e.type === 'devoured' || e.type === 'kill') deaths.push(e.type); });
  const [x, y, z] = center;
  edge.spawnEnemy('slime', [x - radius + 0.1, y, z]);
  edge.spawnEnemy('slime', [x + radius + 0.1, y, z], { attrs: { Health: 0 } });
  while (edge.tick < ruleStep) edge.step();
  assert.deepEqual(deaths, ['devoured', 'kill']);
  assert.equal(edge.stats.kills, 1);
} finally {
  edge.destroy();
}
console.log('心核吞噬与击杀边界通过');

// 同关换局时，恢复上一局已经移除的地形柱。
const terrain = new Terrain(level, { index: new Map() }, {}, new Scene(), {});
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
  noisy.destroy();
}
console.log('表现随机数隔离通过');

// 两种树的形状都沿局部 Y 轴排列。检查各部位高度区间和相邻树的树冠。
for (const name of ['Tree', 'Pine']) {
  const parts = project.prefabs[name].points.map(({ position: [, y], shape }) => {
    const h = shape.kind === 'sphere' ? shape.radius : shape.hy;
    return [y - h, y + h];
  }).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < parts.length; i++) assert.ok(parts[i][0] >= parts[i - 1][1] - 1e-6, name);
}
for (const spec of LEVELS) {
  const trees = buildLevel(defs, spec).scene.objects.filter(o => o.points.some(p => defs.matName[p.material] === 'Root'));
  const crown = o => Math.max(...o.points.map(({ shape }) => shape.radius ?? 0));
  trees.forEach((a, i) => {
    for (const b of trees.slice(i + 1)) {
      const dx = a.position[0] - b.position[0], dz = a.position[2] - b.position[2];
      assert.ok(Math.hypot(dx, dz) >= crown(a) + crown(b), spec.id);
    }
  });
}
console.log('十关树木间距和部位高度通过');
