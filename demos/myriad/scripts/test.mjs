// 无渲染回归检查，使用与正式构建相同的核心和 JSONC。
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
    export { initPhysics } from '@ningine/core';
    export { Defs } from './core/defs';
    export { Session } from './game/session';
    export { buildLevel, LEVELS } from './levels';
  ` },
  bundle: true, format: 'esm', platform: 'neutral', outfile, alias,
});
const { initPhysics, Defs, Session, buildLevel, LEVELS } = await import(pathToFileURL(outfile).href);
await initPhysics(async imports => (await WebAssembly.instantiate(readFileSync(wasm), imports)).instance.exports);
const defs = new Defs(project);
const level = buildLevel(defs, LEVELS[0]);
const rift = level.rifts.find(r => !r.air);
const keg = { tool: 'keg', x: rift.x, y: rift.y, z: rift.z, yaw: 0 };
const wall = { ...keg, tool: 'wall', x: keg.x + 2 };
const planner = new Session(defs, level, { planning: true });
try {
  planner.placeMany([keg, wall]);
  const ids = planner.view.events.filter(e => e.kind === 'object-spawned').map(e => e.object);
  assert.deepEqual(ids.map(o => planner.placementOf(o)), [0, 1]);
  planner.unplace(0);
  assert.equal(planner.placementOf(ids[1]), 0);
  planner.setPlan([keg]);
  assert.equal(planner.view.objectAlive(ids[1]), false);
} finally {
  planner.destroy();
}

// 让敌群触发火药桶，验证物体身份、规律点火、移除和逐步回放。
const plan = [keg];
const live = new Session(defs, level, { plan });
try {
  for (const [dx, dz] of [[1, 0], [0, 1], [0, -1]]) {
    live.driver.spawn(live.prefab('Slime', [keg.x + dx, keg.y + 0.4, keg.z + dz]));
  }
  live.step();
  const point = live.devices[0].point;
  const object = live.view.pointObject[point];
  while (live.tick < 12) live.step();
  const writes = live.driver.log.commands.filter(e => e.command.type === 'setAttribute');
  assert.deepEqual(writes.map(e => e.command), [{ type: 'setAttribute', point, attribute: defs.attr.Temperature, value: 700 }]);
  assert.equal(live.view.hasTag(point, defs.tag.Burning), true);
  assert.equal(live.view.pointObject[point], object);
  while (live.tick < 300) live.step();
  assert.equal(live.view.pointAlive[point], 0);
  assert.ok(live.stats.explosions > 0);
  const copy = new Session(defs, level, { plan, replay: JSON.parse(JSON.stringify(live.driver.log)) });
  try {
    while (copy.tick < live.tick) copy.step();
    assert.equal(copy.driver.hash(), live.driver.hash());
    assert.deepEqual(copy.stats, live.stats);
  } finally {
    copy.destroy();
  }
} finally {
  live.destroy();
}
console.log('布置与撤销、原地点火、逐步回放通过');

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
