import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { compileProject, readProject } from '@ningine/compiler';
import {
  Game, Project, EntityCatalog, ComponentData, GameClock, TickQueue, PointSet, SceneBuilder, gridConnections, quatY, runSteps,
  initPhysics, MODIFIER_APPLIED, OBJECT_SPAWNED, POINT_REMOVED, RAPIER_WASM_FILE,
} from '../dist/game/index.mjs';

const project = compileProject(readProject('demos/elements'));
const defs = new Project(project);
const wasm = readFileSync(new URL('../dist/game/' + RAPIER_WASM_FILE, import.meta.url));
await initPhysics(async imports => (await WebAssembly.instantiate(wasm, imports)).instance.exports);

test('项目按源名称查询，缺失值与无效名称分开处理', () => {
  assert.equal(defs.scene().name, 'Torches');
  assert.equal(defs.radius('HeatRadiation'), 0.9);
  assert.equal(defs.initialValue('Torch', 'handle', 'IgnitionTemperature'), null);
  assert.equal(defs.materialValue('Wood', 'IgnitionTemperature'), defs.initialValue('Torch', 'head', 'IgnitionTemperature'));
  assert.equal(defs.materialName(defs.material('Wood')), 'Wood');
  assert.equal(defs.defaultValue('Temperature'), 20);
  assert.equal(defs.part('Torch', 'base'), 0);
  for (const bad of ['Typo', 'constructor', '__proto__']) {
    for (const query of [
      () => defs.material(bad), () => defs.scene(bad), () => defs.parts(bad),
      () => defs.part('Torch', bad), () => defs.attributeId(bad), () => defs.tagId(bad),
      () => defs.radius(bad), () => defs.instantiate(bad),
    ]) assert.throws(query, new RegExp(bad));
  }
  assert.throws(() => defs.radius('AmbientExchange'), /Nearby/);
});

test('生成和日志使用入队时的物体描述与初速度', () => {
  const game = new Game(defs);
  try {
    const desc = defs.instantiate('Torch');
    const original = structuredClone(desc);
    const velocity = [1, 2, 3];
    game.spawn(desc, { velocity });
    desc.points.length = 0;
    velocity[0] = NaN;
    game.step();
    const spawned = game.view.events.find(e => e.kind === OBJECT_SPAWNED);
    assert.equal(spawned.points.length, original.points.length);
    const { command } = game.log.commands[0];
    assert.deepEqual(command.desc, original);
    assert.deepEqual(command.velocity, [1, 2, 3]);
  } finally { game.destroy(); }
});

test('生成、按名写入、标签通知、规律回执、移除与逐步回放', () => {
  const observed = ['HeatRadiation'];
  const changes = [];
  const live = new Game(defs, {
    scene: 'Torches', observeModifiers: observed,
    onTagChange: (...args) => changes.push(args),
    onAttributeChange: (...args) => changes.push(args),
  });
  try {
    const events = [];
    const step = () => { live.step(); events.push([...live.view.events]); };
    live.spawn('Torch', { position: [1.1, 0, 0], requestId: 0, label: 'test' });
    assert.equal(live.liveObjects.size, 2);
    step();
    const [spawn] = live.view.events;
    assert.equal(spawn.kind, OBJECT_SPAWNED);
    assert.equal(spawn.label, 'test');
    assert.equal(live.liveObjects.size, 3);
    assert.equal(live.dynamicObjects.size, 0);
    const head = spawn.points[defs.part('Torch', 'head')];
    assert.equal(live.attribute(head, 'Temperature'), 20);
    assert.throws(() => live.setAttribute(head, 'Tempera', 5), /Tempera/);
    assert.throws(() => live.impulse(spawn.object, Infinity, 0, 0), /impulse/);
    assert.throws(() => live.impulse(spawn.object, 0, 0, 0, [0, 1e100, 0]), /impulse/);
    assert.throws(() => live.spawn('Torch', { velocity: [NaN, 0, 0] }), /初速度/);
    assert.throws(() => live.spawn('Torch', { position: [Infinity, 0, 0] }), /位置/);
    assert.throws(() => live.spawn({ position: [0, 0, 0], points: [] }), /至少要有一个点/);
    assert.throws(() => live.setAttribute(head, 'Temperature', 1e100), /属性/);
    live.setAttribute(head, 'Temperature', 500);
    step();
    assert.equal(live.view.events.length, 0);
    assert.equal(live.attribute(head, 'Temperature'), 500);
    assert.deepEqual(live.log.commands.map(c => c.command.type), ['spawn', 'setAttribute']);
    while (live.view.tick < 60) step();
    assert.equal(live.hasTag(head, 'Burning'), true);
    assert.ok(changes.some(([p, name, value]) => p === head && name === 'Burning' && value));
    assert.ok(changes.some(([p, name]) => p === head && name === 'Temperature'));
    assert.ok(events.flat().some(e => e.kind === MODIFIER_APPLIED && e.point === head));
    live.remove(spawn.object);
    step();
    assert.equal(live.liveObjects.has(spawn.object), false);
    assert.ok(live.view.events.some(e => e.kind === POINT_REMOVED && e.point === head));
    const log = JSON.parse(JSON.stringify(live.log));
    assert.throws(() => new Game(project, { replay: { ...log, contentHash: 'wrong' } }), /模拟定义/);
    const copy = new Game(project, { observeModifiers: observed, replay: log });
    try {
      copy.remove(0);
      for (const batch of events) {
        copy.step();
        assert.deepEqual(copy.view.events, batch);
      }
      assert.equal(copy.hash(), live.hash());
    } finally { copy.destroy(); }
  } finally { live.destroy(); }
});

test('程序化场景中的部位编号与加载结果一致，自动边界包含旋转后的形状', () => {
  const scene = new SceneBuilder(defs);
  scene.box('Stone', { position: [0, 0, 0], halfExtents: [1, 2, 3], rotation: quatY(Math.PI / 2), attributes: { Temperature: 55 } });
  const torch = scene.prefab('Torch', { position: [4, 0, 0] });
  const data = scene.build('custom');
  scene.sphere('Wood', { position: [6, 0, 0], radius: 1 });
  assert.equal(data.objects.length, 2);
  assert.equal(scene.build('more').bounds.max[0], 7);
  assert.equal(data.bounds.min[0], -3);
  assert.ok(Math.abs(data.bounds.max[2] - 1) < 1e-12);
  const game = new Game(defs, { scene: data });
  try {
    assert.equal(game.attribute(0, 'Temperature'), 55);
    assert.equal(torch.part('head'), game.view.objectPoints(torch.object)[defs.part('Torch', 'head')]);
    assert.equal(game.view.pointCount, scene.pointCount - 1);
  } finally { game.destroy(); }
  assert.deepEqual(gridConnections([[0,0,0], [0,0,1], [1,0,0], [1,0,1]]), [[0,2],[0,1],[1,3],[2,3]]);
});

test('变化订阅独立消费，物理步写入可以先显示，规律步净变化仍按原语义', () => {
  const g = new Game(defs, { scene: 'Torches', trackPoints: true });
  try {
    const point = g.view.objectPoints(1)[defs.part('Torch', 'handle')];
    const net = g.watchPoints(), frame = g.watchPoints({ attributes: ['Temperature'], writes: true });
    const hot = new PointSet(g, p => g.attribute(p, 'Temperature') > 20, { writes: true });
    assert.ok(frame.pending.has(point));
    net.pending.clear();
    frame.pending.clear();
    assert.equal(g.previousTransforms, undefined);
    g.setInterpolation(true);
    const initial = [...g.view.transforms];
    g.setAttribute(point, 'Temperature', 23);
    g.step();
    assert.deepEqual([...g.previousTransforms], initial);
    assert.ok(frame.pending.has(point));
    assert.ok(hot.points.has(point));
    g.setAttribute(point, 'Temperature', 20);
    g.step();
    frame.pending.clear();
    while (!g.step()) {}
    assert.ok(frame.pending.has(point));
    assert.ok(!net.pending.has(point));
    assert.ok(!hot.points.has(point));
    frame.dispose();
    g.remove(1);
    g.step();
    assert.equal(frame.pending.size, 0);
    assert.ok(net.pending.has(point));
    g.setInterpolation(false);
    assert.equal(g.previousTransforms, undefined);
  } finally { g.destroy(); }
});

test('同 tick 调度稳定，追帧不越过回放末尾，记录不受后续写入影响', () => {
  const queue = new TickQueue();
  queue.schedule(2, 'a');
  queue.schedule(1, 'first');
  queue.schedule(2, 'b');
  assert.deepEqual([0, 1, 1, 2, 2].map(t => queue.take(t)), [undefined, 'first', undefined, 'a', 'b']);
  const live = new Game(defs);
  try {
    live.step();
    const record = live.captureReplay();
    live.remove(0);
    live.step();
    assert.equal(record.log.commands.length, 0);
    const copy = new Game(defs, { replay: record.log });
    try {
      const clock = new GameClock();
      assert.equal(copy.verifyReplay(record), false);
      assert.equal(clock.advance(0.1, () => copy.step(), 5, record.tick), 1);
      assert.equal(clock.alpha, 1);
      assert.equal(copy.verifyReplay(record), true);
    } finally { copy.destroy(); }
  } finally { live.destroy(); }
});

test('世界坐标查询按中心筛选，拆分后部位身份稳定且归属更新', () => {
  const g = new Game(defs, { scene: 'Bridge' });
  try {
    const bridge = g.instance(g.view.objectPoints(3), 'Bridge');
    const center = bridge.part('center'), pos = [];
    g.view.pointPosition(center, pos);
    const ids = [bridge.part('a'), bridge.part('b'), center];
    assert.deepEqual([...g.query.cylinder(pos, 1, 0)], ids);
    assert.deepEqual([...g.query.box(pos, [1, 0, 0])], ids);
    assert.equal(g.query.nearest(pos, 1, p => p !== center), ids[0]);
    assert.equal(g.query.nearest(pos, 0), center);
    assert.equal(bridge.objectOf('left'), bridge.objectOf('right'));
    const counts = [];
    const { steps } = runSteps(g, 700, {
      until: game => game.view.tick === 600,
      afterStep: game => counts.push(game.view.events.length),
    });
    assert.equal(steps, 600);
    assert.equal(counts.length, steps);
    assert.equal(counts.reduce((sum, n) => sum + n, 0), 2);
    assert.equal(bridge.objectOf('center'), null);
    assert.equal(g.query.pointBounds(center), null);
    assert.notEqual(bridge.objectOf('left'), bridge.objectOf('right'));
    assert.ok(g.query.objectBounds(bridge.objectOf('left')));
    assert.equal(g.hash(), '37ec3879');
  } finally { g.destroy(); }
});

test('中途挂载的显示订阅能收到同轮回退，规划沙盘不可误存为战斗日志', () => {
  const data = compileProject({ 'demo.jsonc': JSON.stringify({
    attributes: { X: { default: 0 } },
    materials: { Dot: {} },
    scenes: { Empty: { bounds: { min: [-1,-1,-1], max: [1,1,1] }, objects: [] } },
    modifiers: { Reset: { trigger: 'OnTick', target: 'Self',
      effects: [{ type: 'SetAttribute', attribute: 'X', value: 0 }] } },
  }) });
  const project = new Project(data);
  const scene = new SceneBuilder(project);
  scene.sphere('Dot', { position: [0, 0, 0], radius: 1, fixed: true });
  const g = new Game(project, { scene: scene.build('demo'), trackPoints: true });
  try {
    g.setAttribute(0, 'X', 1);
    g.step();
    const display = g.watchPoints({ writes: true });
    display.pending.clear();
    assert.equal(g.attribute(0, 'X'), 1);
    while (!g.step()) {}
    assert.equal(g.attribute(0, 'X'), 0);
    assert.deepEqual([...display.pending], [0]);
    g.settle();
    assert.throws(() => g.captureReplay(), /settle/);
  } finally { g.destroy(); }
});

test('实体组件顺序、控制权、回放和锚点生命周期', () => {
  const recipe = { prefab: 'Torch', anchor: 'base', components: ['watch', 'heat'], controller: 'delay' };
  const phase = new ComponentData(() => ({ ticks: 0 }));
  const registry = {
    components: {
      watch: { update(log) { log.push('watch'); }, dispose(log) { log.push('stop'); } },
      heat: { requires: ['watch'],
        update(log, { game, instance }) { log.push('heat'); game.setAttribute(instance.part('head'), 'Temperature', 80); },
        removed(log, { instance }, _, e) { if (e.point === instance.part('base')) log.push('removed'); },
        dispose(log) { log.push('dispose'); },
      },
    },
    controllers: { delay: {
      columns: [phase],
      update(_, entity) { return ++entity.get(phase).ticks === 2; },
      replay(log) { log.push('observe'); },
    } },
  };
  const assemble = data => new EntityCatalog(defs, { lamp: { ...recipe, ...data } }, registry);
  assert.throws(() => assemble({ components: ['heat'] }), /lamp.*heat.*watch/);
  assert.throws(() => assemble({ controller: 'unknown' }), /lamp.*unknown/);
  assert.throws(() => assemble({ anchor: 'unknown' }), /lamp.*Torch.*unknown/);
  const catalog = assemble({});
  const bind = (g, log) => catalog.attach(g, log, { create: (_, e) => e.instance });
  const live = new Game(defs), log = [];
  try {
    const lamps = bind(live, log);
    live.spawn(catalog.get('lamp').instantiate({ position: [2, 0, 0] }), { label: 'lamp' });
    live.step();
    const [lamp] = lamps.values();
    assert.deepEqual(lamps.part(lamp.part('head')), { id: 'lamp', index: defs.part('Torch', 'head') });
    live.step();
    assert.deepEqual(log, []);
    live.step();
    assert.deepEqual(log, ['watch', 'heat']);
    live.remove(lamp.objectOf('base'));
    live.step();
    assert.equal(lamps.size, 0);
    assert.equal(live.entities.column(phase).size, 0);
    assert.equal(lamps.part(lamp.part('head')), undefined);
    assert.deepEqual(log, ['watch', 'heat', 'removed', 'dispose', 'stop']);
    const recording = live.captureReplay(), trace = [];
    const copy = new Game(defs, { replay: recording.log });
    try {
      bind(copy, trace);
      while (copy.view.tick < recording.tick) copy.step();
      assert.ok(copy.verifyReplay(recording));
      assert.deepEqual(trace, ['observe', 'observe', 'observe', 'removed', 'dispose', 'stop']);
    } finally { copy.destroy(); }
  } finally { live.destroy(); }
  assert.equal(log.length, 5);
});

test('实体随锚点跨刚体拆分，末尾只释放一次', () => {
  const scene = defs.scene('Bridge');
  const game = new Game(defs, { scene: { ...scene, objects: scene.objects.slice(0, 3) } });
  const catalog = new EntityCatalog(defs, {
    deck: { prefab: 'Bridge', anchor: 'right', components: ['track'], overrides: { 'center.Temperature': 500 } },
  }, {
    components: { track: {
      split(log, { instance }, _, e) { log.push([e.object, instance.objectOf('right')]); },
      dispose(log) { log.push('disposed'); },
    } },
  });
  const deck = catalog.get('deck'), center = defs.part('Bridge', 'center');
  assert.equal(deck.initialValue('Temperature', 'center'), 500);
  const scale = point => ({ attributes: { Temperature: 0.5 * point.initial.values[defs.attributeId('Temperature')] } });
  const temperature = desc => desc.points[center].initial.values[defs.attributeId('Temperature')];
  assert.equal(temperature(deck.instantiate({ perPoint: scale })), 250);
  assert.equal(temperature(deck.instantiate({ perPoint: scale, overrides: { 'center.Temperature': 400 } })), 400);
  assert.equal(temperature(deck.instantiate()), 500);
  const log = [];
  const live = catalog.attach(game, log, { create: (_, e) => e.instance });
  try {
    game.spawn(catalog.get('deck').instantiate({ position: [0, 1.62, 0] }), { label: 'deck' });
    for (let i = 0; i < 600; i++) game.step();
    const [instance] = live.values();
    assert.notEqual(instance.objectOf('left'), instance.objectOf('right'));
    assert.deepEqual(live.part(instance.part('left')), { id: 'deck', index: defs.part('Bridge', 'left') });
    assert.deepEqual(log, [[instance.objectOf('right'), instance.objectOf('right')]]);
  } finally { game.destroy(); }
  assert.equal(live.size, 0);
  assert.equal(log.at(-1), 'disposed');
});

test('组件列按需共享、跨局隔离并在装配失败时回滚', () => {
  let created = 0;
  const clock = new ComponentData(() => ({ value: ++created }));
  const lamp = { prefab: 'Torch', anchor: 'base' };
  const catalog = new EntityCatalog(defs, {
    normal: { ...lamp, components: ['count', 'observe'] },
    plain: lamp, broken: { ...lamp, components: ['count', 'fail'] },
  }, { components: {
    count: {
      columns: [clock],
      update(_, e) { e.get(clock).value++; },
      dispose(log, e) { log.push(-e.get(clock).value); },
    },
    observe: { columns: [clock], update(log, e) { log.push(e.get(clock).value); } },
    fail: { init() { throw new Error('test failure'); } },
  } });
  const a = new Game(defs), b = new Game(defs), log = [];
  const attach = game => catalog.attach(game, log, { create: (_, e) => e.point });
  const first = attach(a), second = attach(b);
  const spawn = (game, label) => game.spawn('Torch', { label, position: [2, 0, 0] });
  const left = a.entities.column(clock), right = b.entities.column(clock);
  try {
    spawn(a, 'normal'); spawn(a, 'plain'); spawn(a, 'normal');
    spawn(b, 'normal');
    a.step(); b.step();
    assert.deepEqual([first.size, second.size, left.size, right.size, created], [3, 1, 2, 1, 3]);
    const [point] = first.keys();
    assert.notEqual(left.get(point), right.get(point));
    a.step();
    assert.deepEqual(log, [2, 3]);
    assert.equal(right.get(point).value, 3);
    spawn(b, 'broken');
    assert.throws(() => b.step(), /broken.*fail.*test failure/);
    assert.deepEqual([second.size, right.size, log.at(-1)], [1, 1, -4]);
    assert.equal(b.entities.part(b.view.events.find(e => e.label === 'broken').points[0]), undefined);
  } finally { a.destroy(); b.destroy(); }
  assert.deepEqual([first.size, second.size, left.size, right.size], [0, 0, 0, 0]);
  assert.deepEqual(log.slice(-3), [-3, -2, -4]);
});
