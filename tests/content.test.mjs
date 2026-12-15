import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { compileContent, compileProject, generateTypes, instantiatePrefab, overrideBinding, readProject } from '@ningine/compiler';
import {
  createSim, destroySim, enqueueCommand, hashState, hashToHex, initPhysics,
  loadScene, MODIFIER_APPLIED, OBJECT_SPLIT, POINT_REMOVED, replay, SimulationError, stepPhysics, stepRules, stepSim, viewOf,
} from '../dist/core/index.mjs';

const wasm = readFileSync(new URL('../dist/core/rapier_wasm3d_bg.wasm', import.meta.url));
await initPhysics(async imports => (await WebAssembly.instantiate(wasm, imports)).instance.exports);
const files = readProject('demos/elements');
const project = compileProject(files);

function run(data, name, check, options) {
  const sim = createSim(data.definitions, options);
  try {
    loadScene(sim, data.scenes.find(scene => scene.name === name));
    check(sim, viewOf(sim));
  } finally {
    destroySim(sim);
  }
}

function until(sim, tick) {
  while (sim.tick < tick) stepSim(sim);
}

test('演示只含数据，文件顺序不影响编译结果', () => {
  for (const file of readdirSync('demos/elements', { recursive: true, withFileTypes: true })) {
    if (!file.isDirectory()) assert.ok(file.name === 'package.json' || file.name.endsWith('.ning'));
  }
  assert.deepEqual(compileProject(Object.fromEntries(Object.entries(files).reverse())), project);
});

test('实体按文件发现，继承字段可追踪，外观与模拟独立', () => {
  const source = entity => `entity ${JSON.stringify(entity)}`;
  const base = { kind: 'light', abstract: true, body: { prefab: 'Torch', anchor: 'base' },
    behavior: { components: ['flicker'], controller: 'night' }, appearance: { tint: 'red', size: 2 } };
  const lamp = { extends: 'base', behavior: { components: [], controller: null }, body: { overrides: { 'head.Temperature': 400 } } };
  const compile = (entry, extra) => compileContent({ ...files, 'base.ning': source(base), 'lights/lamp.ning': source(entry), ...extra });
  const result = compile(lamp);
  assert.deepEqual(result.entities.map(e => e.id), ['lamp']);
  const [entity] = result.entities;
  assert.equal(entity.logic.anchor, 'base');
  assert.deepEqual(entity.logic.components, []);
  assert.ok(!('controller' in entity.logic) && !('appearance' in entity.logic));
  const { origins, prefab } = result.inspect('lamp');
  assert.match(origins['body.anchor'], /^base.ning:1:/);
  assert.match(prefab.points.head.values.Temperature.from, /lamp.ning:1:/);
  assert.equal(prefab.points.head.values.Temperature.value, 400);
  const variant = compile({ ...lamp, appearance: { tint: 'blue' } });
  assert.deepEqual({ ...variant.entities[0].appearance }, { tint: 'blue', size: 2 });
  assert.deepEqual(variant.project, project);
  assert.throws(() => compile({ extends: 'missing' }), /lamp.ning.*missing/);
  assert.throws(() => compile(lamp, { 'base.ning': source({ extends: 'lamp' }) }), /循环引用/);
  assert.throws(() => compile(lamp, { 'other/lamp.ning': source(lamp) }), /重复实体/);
  assert.throws(() => compile({ ...lamp, body: { anchor: 'absent' } }), /lamp.*absent/);
  assert.throws(() => compile({ ...lamp, body: { overrides: { 'head.Unknown': 1 } } }), /lamp.*Unknown/);
});

test('错误定位到文件和定义，拒绝歧义、无效引用、越界和非法连接', () => {
  const check = source => compileProject({ ...files, 'z.ning': source });
  for (const fragment of [
    'tags [] tags []',
    'material Wood {}',
    'material New {traits: {Missing: {}}}',
    'attr X {default: -1, min: 0}',
    'rule X { Script }',
    'trait X {traits: {X: {}}}',
    'prefab X { point p Wood sphere(1) at [0,0,0] connect p -> p }',
  ]) assert.throws(() => check(fragment), /z\.ning:1:\d+/);
  assert.throws(() => check('rule X {\n  when #Missing\n  remove\n}'), /z\.ning:2:8 .*Missing/);
  assert.throws(() => check('rule X {\n  Fuel += self.Missing\n}'), /z\.ning:2:11 .*Missing/);
  assert.throws(() => check('attr X {\n  min: 0, min: 2\n}'), /z\.ning:2:11 .*重复字段 min/);
});

test('预制体可以跨文件继承部位和连接，按最终名称解析前向引用', () => {
  const point = 'Wood sphere(0.12) at [0, 2, 0]';
  const compile = source => compileProject({ ...files, 'variant.ning': source });
  const cap = `prefab TorchCap extends Torch { point head ${point} }`;
  const lit = `prefab Decorated extends TorchCap { point decoration ${point} connect decoration -> head }`;
  const { Torch, Decorated } = compile(lit + '\n' + cap).prefabs;
  assert.equal(Decorated.fixed, true);
  assert.equal(Decorated.points.length, Torch.points.length + 1);
  assert.notEqual(Torch.points[Torch.parts.head].shape.radius, 0.12);
  assert.equal(Decorated.points[Decorated.parts.head].shape.radius, 0.12);
  assert.deepEqual(Decorated.connections, [['head', 'handle'], ['handle', 'base'], ['decoration', 'head']]
    .map(edge => edge.map(name => Decorated.parts[name])));
  assert.throws(() => compile(lit), /variant.ning.*extends.*TorchCap/);
  assert.throws(() => compile(`prefab A extends B { point p ${point} } prefab B extends A { point p ${point} }`), /循环引用/);
});

// 与演示无关的信号传递。全部行为由数据描述，验证同一步条件与右值均读取旧状态。
const compile = source => compileProject({ 'example.ning': source });
const send = (name, effects, target = 'Connected') => `
  rule ${name} -> ${target} {
    when all(#Powered, has Power)
    where any(Power < min(self.Power, 10), all(!#Powered, !has Power))
    ${effects}
  }
`;
const transmit = 'Power = self.Power; Power += target.Power';
const reset = 'rule Reset { when #Powered; drop #Powered }';

function circuit(rules = send('Send', transmit + '; add #Powered') + reset) {
  return `
    tags [${Array.from({ length: 32 }, (_, i) => 'Flag' + i)}, Powered]
    attr Power {default: 0, max: 10}
    ${rules}
    trait Signal {attributes: {Power: 1}}
    material Metal {traits: {Signal: {Power: 2}}}
    prefab Circuit fixed {
      point a Metal sphere(0.1) at [0,0,0] {tags: [Powered], attributes: {Power: 4}}
      point b Metal sphere(0.1) at [1,0,0]
      point c Metal sphere(0.1) at [2,0,0]
      connect a -> b -> c
    }
    scene Test {
      bounds [-2,-2,-2] [3,3,3]
      place Circuit at [0,0,0] {overrides: {"a.Power": 6}}
    }
  `;
}

test('预制体保留名称索引，场景与运行时共享覆盖校验且实例互不影响', () => {
  const data = compile(circuit());
  const src = data.prefabs.Circuit;
  assert.deepEqual(src.parts, { a: 0, b: 1, c: 2 });
  const make = overrides => instantiatePrefab(data, 'Circuit', { overrides });
  assert.deepEqual(make({ 'a.Power': 6 }), data.scenes[0].objects[0]);
  assert.equal(src.points[src.parts.a].initial.values[0], 4);
  assert.throws(() => make({ 'd.Power': 2 }), /未知部位/);
  assert.throws(() => make({ 'b.Unknown': 2 }), /未知引用/);
  for (const value of [Infinity, NaN, 11]) assert.throws(() => make({ 'b.Power': value }), /超出范围/);
  assert.throws(() => overrideBinding(data.definitions, src.points[0].initial, {}, ['Unknown']), /未知引用/);
  assert.match(generateTypes(data), /type AttrName = "Power"/);
  assert.match(generateTypes(data), /type TagName = .*"Powered"/);
});

test('新属性、跨字标签、连接选择、延迟提交、冲突覆盖与回放', () => {
  const data = compile(circuit());
  run(data, 'Test', (sim, view) => {
    const state = () => [0, 1, 2].map(p => [view.attribute(p, 0), view.hasTag(p, 32)]);
    assert.deepEqual(state(), [[6,true],[2,false],[2,false]]);
    until(sim, 6);
    assert.deepEqual(state(), [[6,false],[8,true],[2,false]]);
    enqueueCommand(sim, { type: 'spawn', desc: data.prefabs.Circuit });
    until(sim, 12);
    assert.deepEqual(state(), [[10,true],[8,false],[10,true]]);
    assert.equal(view.attribute(3, 0), 4);
    const log = JSON.parse(JSON.stringify(sim.commandLog));
    run(data, 'Test', copy => {
      replay(copy, log, 12);
      assert.equal(hashState(copy), hashState(sim));
    });
    const changed = circuit(send('Send', transmit) + reset);
    run(compile(changed), 'Test', other => {
      assert.throws(() => replay(other, log, 12), /模拟定义/);
      assert.equal(other.tick, 0);
    });
    const recolored = circuit() + 'presentation {materials {Metal: "#ff0000"}}';
    run(compile(recolored), 'Test', copy => replay(copy, log, 12));
  });
});

test('特性默认值冲突必须由使用者消解', () => {
  const input = attributes => `
    attr Power {}
    trait Signal {attributes: {Power: 1}}
    trait Second {attributes: {Power: 9}}
    material Metal {traits: {Signal: {Power: 2}, Second: {}}, attributes: ${attributes}}
    scene Empty { bounds [-1,-1,-1] [1,1,1] }
  `;
  assert.throws(() => compile(input('{}')), /冲突/);
  assert.equal(compile(input('{Power: 3}')).definitions.materials[0].values[0], 3);
});

test('附近选择不截断，等待中的源点能影响后来生成的点', () => {
  const data = compile(circuit(send('Send', transmit + '; add #Powered', 'Nearby(500)')) +
    'prefab Single fixed { point p Metal sphere(0.1) at [1,0,0] }');
  run(data, 'Test', (sim, view) => {
    until(sim, 18);
    for (let i = 0; i < 300; i++) {
      enqueueCommand(sim, { type: 'spawn', desc: { ...data.prefabs.Single, position: [i, 0, 0] } });
    }
    until(sim, 24);
    assert.equal(view.pointCount, 303);
    assert.ok(view.hasTag(302, 32));
    assert.equal(view.attribute(302, 0), 10);
  });
});

test('确定性：火炬先后引燃、烧尽，桥的连通性独立决定是否拆分', () => {
  for (const [name, expected] of Object.entries({ Torches: '7e19c5ff', Bridge: '37ec3879', Reinforced: 'fec0e6d6' })) {
    run(project, name, (sim, view) => {
      const burning = () => Array.from({length: view.pointCount}, (_, i) => i)
        .filter(i => view.pointAlive[i] && view.hasTag(i, project.definitions.tags.indexOf('Burning'))).length;
      until(sim, 6);
      assert.equal(burning(), 1);
      until(sim, 132);
      assert.equal(burning(), name === 'Torches' ? 2 : 1);
      until(sim, 600);
      assert.equal(burning(), 0);
      assert.deepEqual(view.events.map(e => e.kind), name === 'Torches' ? [POINT_REMOVED, POINT_REMOVED] :
        name === 'Bridge' ? [POINT_REMOVED, OBJECT_SPLIT] : [POINT_REMOVED]);
      assert.equal(hashToHex(hashState(sim)), expected, name);
    });
  }
});

// 单点预制体场景，所有属性、规律及覆盖都走 .ning 编译入口。
function example(attributes, rules, instances) {
  const prefabs = [], objects = [];
  for (const [i, { x = i, fixed = true, values = {}, tags = [], overrides = {} }] of instances.entries()) {
    prefabs.push(`prefab P${i} ${fixed ? 'fixed' : 'dynamic'} {
      point p Blank sphere(0.05) at [0,0,0] ${JSON.stringify({ attributes: values, tags })}
    }`);
    objects.push(`place P${i} at [${x},0,0] ${JSON.stringify({ overrides })}`);
  }
  return `
    ${attributes}
    tags [Tower, Wet, Frozen]
    material Blank {}
    ${rules}
    ${prefabs.join('\n')}
    scene Test { bounds [-5,-5,-5] [5,5,5] ${objects.join('\n')} }
  `;
}

const friction = 'attr Friction {default: 0.5}';
const tower = { tags: ['Tower'] };

test('公式语法、保留字和来源约束在编译时检查', () => {
  const input = example(friction, '', [{}]);
  for (const value of ['self.Missing', 'target.', 'min(1)', 'Math.sin(1)', 'sin(2', '2 3', '1e999', '2 ** 3']) {
    assert.throws(() => compile(input + `rule Bad { Friction = ${value} }`), /example\.ning:\d+:\d+ modifiers\.Bad\.effects\.0\.value 公式/);
  }
  for (const name of ['self', 'target', 'min', 'clamp', 'cos', 'pow']) {
    assert.throws(() => compile(input + `attr ${name} {}`), /保留字/);
    assert.throws(() => compile(`tags [${name}]`), /保留字/);
  }
  assert.throws(() => compile(input + 'attr X-Y {}'));
  assert.throws(() => compile(input + 'material Bad {modifiers: []}'));
  assert.throws(() => compile(input + 'rule Bad -> Nearby(2) { modify Once Friction Multiply min(1,self.Friction) }'), /Once/);
});

test('确定性：结构化公式、双精度中间结果、单精度比较与全局规律', () => {
  const value = 'clamp(1e1 / 2 / 5 + 2 * (3 - -1), 0, 8) + min(+1, max(2, /* 上限 */ 3))' +
    '+ sin(0) + cos(0) + tan(0) + atan2(0,1) + exp(0) + log(1) + pow(2,3) + (16777216+1-16777216)';
  const rule = `rule Global { when Friction == 0.1, Friction > self.Friction-1e+2; Friction = ${value} }`;
  const data = compile(example('attr Friction {default: 0.1}', rule, [{}]));
  assert.equal(typeof data.definitions.modifiers[0].effects[0].value, 'object');
  run(JSON.parse(JSON.stringify(data)), 'Test', (sim, view) => {
    until(sim, 18);
    enqueueCommand(sim, { type: 'spawn', desc: data.prefabs.P0 });
    until(sim, 24);
    assert.deepEqual([view.attribute(0,0), view.attribute(1,0)], [20,20]);
  });
});

function expectStopped(sim, advance, phase, tick, location) {
  let failure;
  assert.throws(advance, error => {
    assert.ok(error instanceof SimulationError);
    assert.ok(error.cause instanceof Error);
    assert.deepEqual([error.phase, error.tick, error.location], [phase, tick, location]);
    failure = error;
    return true;
  });
  for (const step of [stepSim, stepPhysics, stepRules]) {
    assert.throws(() => step(sim), error => error === failure);
    assert.equal(sim.tick, tick);
  }
}

test('物理步和规律步保留首次错误，任一入口再推进都不会重试', () => {
  const data = compile(example(friction, '', [{}]));
  run(data, 'Test', sim => {
    enqueueCommand(sim, { type: 'spawn', desc: data.prefabs.P0 });
    expectStopped(sim, () => stepPhysics(sim), 'physics', 0, 'commands.0 spawn');
    assert.equal(sim.commandLog.commands.length, 1);
  }, { onPointsBound(object) { if (object === 1) throw new Error('绑定失败'); } });
  for (const value of ['1/0', 'log(-1)', 'clamp(0,2,1)', 'pow(-1,0.5)', 'exp(1000)', '1e100', 'min(1,1e308*2)']) {
    run(compile(example(friction, `rule Bad { Friction = ${value} }`, [{}])), 'Test', sim => {
      expectStopped(sim, () => until(sim, 6), 'rules', 6, 'Bad.effects.0 来源 0 目标 0');
    });
  }
});

test('缺省燃点区别于零，有燃料的高温铁不着火，铁柄在火灭后回温', () => {
  const id = name => project.definitions.attributes.findIndex(a => a.name === name);
  const burning = project.definitions.tags.indexOf('Burning');
  const altered = structuredClone(project);
  const handle = altered.scenes.find(s => s.name === 'Torches').objects[0].points[1];
  handle.initial.values[id('Temperature')] = 500;
  handle.initial.values[id('Fuel')] = 40;
  run(altered, 'Torches', (sim, view) => {
    assert.equal(view.hasAttribute(1, id('IgnitionTemperature')), false);
    assert.equal(view.attribute(1, id('IgnitionTemperature')), null);
    until(sim, 132);
    assert.equal(view.hasTag(1, burning), false);
    const hot = view.attribute(1, id('Temperature'));
    until(sim, 3600);
    assert.ok(hot > 300 && view.attribute(1, id('Temperature')) < 20.01);
  });
  handle.initial.values[id('IgnitionTemperature')] = 0;
  run(altered, 'Torches', (sim, view) => {
    until(sim, 6);
    assert.equal(view.hasTag(1, burning), true);
  });
});

test('确定性：多来源聚合、移除最后一个来源、休眠恢复、生成与回放', () => {
  for (const [mode, expected] of [['Once', 0.5], ['Min', 0.5], ['Max', 0.8], ['PerSource', 0.4]]) {
    const effect = `modify ${mode} Friction Multiply ${mode === 'Once' ? 0.5 : 'self.Power'}`;
    const data = compile(example(friction + ' attr Power {}', `rule Aura -> Nearby(2) { when #Tower; ${effect} }`, [
      { values: { Friction: 0.8 }, overrides: { 'p.Friction': 1 } },
      { ...tower, values: { Power: 0.5 } }, { ...tower, values: { Power: 0.8 } },
    ]));
    const changes = [];
    run(data, 'Test', (sim, view) => {
      until(sim, 18);
      assert.equal(view.baseAttribute(0,0), 1);
      assert.equal(view.attribute(0,0), Math.fround(expected));
      assert.deepEqual(changes, [Math.fround(expected)]);
      enqueueCommand(sim, { type: 'spawn', desc: { ...data.prefabs.P0, position: [9,0,0] } });
      enqueueCommand(sim, { type: 'remove', object: 1 });
      until(sim, 30);
      assert.equal(view.attribute(0,0), Math.fround(mode === 'Once' ? 0.5 : 0.8));
      enqueueCommand(sim, { type: 'remove', object: 2 });
      until(sim, 36);
      assert.equal(view.attribute(0,0), 1);
      assert.equal(changes.at(-1), 1);
      run(data, 'Test', copy => {
        replay(copy, JSON.parse(JSON.stringify(sim.commandLog)), 36);
        assert.equal(hashState(copy), hashState(sim));
      });
    }, { onAttributeChange(p, id, v) { if (p === 0 && id === 0) changes.push(v); } });
  }
});

test('临时修正按固定运算顺序组合，离开范围后保留永久变化', () => {
  const aura = `rule Aura -> Nearby(2) {
    when #Tower
    modify Once Friction AtMost 0.5
    modify Once Friction Multiply 0.5
    modify Once Friction Add 0.25
    modify Once Friction AtLeast 0.3
  }`;
  const modifiers = aura + 'rule Polish { when Friction == 0.375; Friction = 0.25 }';
  run(compile(example(friction, modifiers, [{ fixed: false }, tower])), 'Test', (sim, view) => {
    until(sim, 6);
    assert.equal(view.baseAttribute(0,0), 0.25);
    assert.equal(view.attribute(0,0), Math.fround(0.3));
    until(sim, 60);
    assert.equal(view.attribute(0,0), 0.25);
  });
  run(compile(example(friction, aura, [{ fixed: false }, tower])), 'Test', (sim, view) => {
    until(sim, 6);
    assert.equal(view.attribute(0,0), 0.375);
    until(sim, 60);
    assert.equal(view.attribute(0,0), 0.5);
  });
});

test('约束取最大下限和最小上限，冲突停止模拟', () => {
  const caps = 'modify Once Friction AtMost 0.02; modify Once Friction AtMost 0.05';
  const floors = 'modify Once Friction AtLeast 0.7; modify Once Friction AtLeast 0.6';
  for (const [rule, value] of [[caps, 0.02], [floors, 0.7]]) {
    run(compile(example(friction, `rule Rule { ${rule} }`, [{}])), 'Test', (sim, view) => {
      until(sim, 18);
      assert.equal(view.attribute(0,0), Math.fround(value));
    });
  }
  run(compile(example(friction, `rule Wet { ${caps} } rule Grip { ${floors} }`, [{}])), 'Test', sim => {
    assert.throws(() => until(sim, 6), /Friction.*Grip.*Wet.*下限超过上限/);
  });
});

test('确定性：仅用 .ning 双向换热，HeatMass 与比热决定热容量', () => {
  const data = compile(example('attr Temperature {} attr HeatMass {} attr SpecificHeat {}', `
    rule Exchange -> Nearby(2) {
      Temperature += (self.Temperature - target.Temperature) / (target.HeatMass * target.SpecificHeat) perSecond
    }`, [
    { values: { Temperature: 100, HeatMass: 2, SpecificHeat: 1 } },
    { values: { Temperature: 20, HeatMass: 1, SpecificHeat: 4 } },
  ]));
  run(data, 'Test', (sim, view) => {
    const id = data.definitions.attributes.findIndex(a => a.name === 'Temperature');
    until(sim, 6);
    assert.deepEqual([view.attribute(0,id), view.attribute(1,id)], [96,22]);
    until(sim, 600);
    assert.ok(Math.abs(2 * view.attribute(0,id) + 4 * view.attribute(1,id) - 280) < 0.001);
  });
});

test('连接来源烧尽后撤销，拆分出的碰撞体读取仍有效的自身修正', () => {
  const input = `
    ${friction}
    tags [Tower, Wet, Frozen]
    material Blank {}
    rule NearbyFloor -> Connected { when #Tower; modify Once Friction AtLeast 0.8 }
    rule Slippery { when #Wet; modify Once Friction Multiply 0.5 }
    rule BurnOut { when #Frozen; remove }
    rule Freeze { when #Tower; add #Frozen }
    prefab P0 fixed {
      point a Blank sphere(0.05) at [0,0,0]
      point b Blank sphere(0.05) at [1,0,0] {tags: [Tower]}
      point c Blank sphere(0.05) at [2,0,0] {tags: [Wet]}
      connect a -> b -> c
    }
    scene Test { bounds [-5,-5,-5] [5,5,5] place P0 at [0,0,0] }
  `;
  const ready = [], changed = [];
  run(compile(input), 'Test', (sim, view) => {
    until(sim, 6);
    assert.equal(view.attribute(2,0), Math.fround(0.8));
    changed.length = 0;
    until(sim, 12);
    assert.equal(view.attribute(0,0), 0.5);
    assert.equal(view.attribute(2,0), 0.25);
    assert.equal(view.events.at(-1).kind, OBJECT_SPLIT);
    assert.deepEqual(ready, [[0,0.5], [1,0.5], [2,0.5], [2,0.25]]);
    assert.deepEqual(changed, [[0,0.5]]);
  }, {
    onShapeReady(point, read) { ready.push([point, read(0)]); },
    onAttributeChange(point, id, value) { changed.push([point,value]); },
  });
});

test('永久写入被上限遮住时不重复同步，实例基础值仍持续改变', () => {
  const data = compile(example(friction, `
    rule Cap -> Nearby(2) { when #Tower; modify Once Friction AtMost 0.25 }
    rule Increase { when !#Tower; Friction += 0.125 }
  `, [{ overrides: { 'p.Friction': 1 } }, tower]));
  const log = [];
  run(data, 'Test', (sim, view) => {
    until(sim, 30);
    assert.equal(view.baseAttribute(0,0), 1.625);
    assert.deepEqual(log, [0.25]);
    enqueueCommand(sim, { type: 'remove', object: 1 });
    until(sim, 36);
    assert.deepEqual(log, [0.25, 1.75]);
  }, { onAttributeChange(point, id, value) { log.push(value); } });
});


test('按名订阅永久效果，按来源与目标去重，回放与未订阅时的状态一致', () => {
  const data = compile(circuit());
  const options = { observeModifiers: ['Send', 'Reset'] };
  assert.throws(() => createSim(data.definitions, { observeModifiers: ['Sned'] }), /modifiers.Sned/);
  run(data, 'Test', (sim, v) => {
    enqueueCommand(sim, { type: 'spawn', desc: data.prefabs.Circuit, requestId: 0, label: 'worker' });
    until(sim, 6);
    assert.deepEqual([v.events[0].requestId, v.events[0].label], [0, 'worker']);
    const applied = v.events.filter(e => e.kind === MODIFIER_APPLIED);
    assert.deepEqual(applied.map(e => [e.tick, e.modifier, e.point, e.other]), [
      [6, 'Send', 0, 1], [6, 'Send', 3, 4], [6, 'Reset', 0, 0], [6, 'Reset', 3, 3],
    ]);
    const log = JSON.parse(JSON.stringify(sim.commandLog));
    for (const opts of [undefined, options]) run(data, 'Test', (copy, view) => {
      replay(copy, log, 6);
      assert.equal(hashState(copy), hashState(sim));
      assert.deepEqual(view.events, opts ? v.events : [v.events[0]]);
    }, opts);
  }, options);
});

test('被覆盖、未改变、缺失、同批移除的写入不发事件，移除来源先于移除回执', () => {
  const input = (power, extra = '') => circuit(
    'attr Optional {}' +
    send('A', 'Power = 9; add #Powered') +
    send('B', `Power = ${power}; drop #Powered`) +
    send('C', 'Optional = 1') +
    send('D', 'modify Once Power Add 1') + extra
  );
  const data = compile(input(2));
  assert.throws(() => createSim(data.definitions, { observeModifiers: ['D'] }), /永久效果/);
  const options = { observeModifiers: ['A', 'B', 'C'] };
  run(data, 'Test', (sim, v) => {
    until(sim, 6);
    assert.deepEqual(v.events, []);
  }, options);
  run(compile(input(8)), 'Test', (sim, v) => {
    until(sim, 6);
    assert.deepEqual(v.events.map(e => e.modifier), ['B']);
  }, options);
  run(compile(input(8, send('E', 'remove; remove'))), 'Test', (sim, v) => {
    until(sim, 6);
    assert.deepEqual(v.events.filter(e => e.kind === MODIFIER_APPLIED).map(e => [e.modifier, e.point, e.other]), [['E', 0, 1]]);
    assert.equal(v.events[1].kind, POINT_REMOVED);
  }, { observeModifiers: [...options.observeModifiers, 'E'] });
});

test('确定性：14 种 .ning 触发器按边沿计数，休眠、拆分、重复生成和回放', () => {
  const data = JSON.parse(JSON.stringify(compileProject(readProject('examples/triggers'))));
  run(data, 'Test', (sim, view) => {
    const hashes = [];
    function advance(tick) {
      while (sim.tick < tick) {
        stepSim(sim);
        hashes.push(hashState(sim));
      }
    }
    function check(point, expected) {
      for (const [type, n] of Object.entries(expected)) {
        const id = data.definitions.attributes.findIndex(a => a.name === 'On' + type);
        assert.equal(view.attribute(point, id), n, 'tick ' + sim.tick + ' point ' + point + ' On' + type);
      }
    }
    advance(6);
    check(0, { Tick: 1, Spawn: 1, Timer: 0, CollisionEnter: 1, CollisionExit: 0, EnterRadius: 1, ExitRadius: 0 });
    check(1, { Tick: 0, CollisionEnter: 0, EnterRadius: 0 });
    check(4, { Split: 0, Remove: 0, TagAdded: 0 });
    advance(12);
    check(0, { Tick: 2, Spawn: 1, Timer: 1, TagAdded: 0, AttributeChanged: 0, AttributeCrossed: 0,
      ModifierApplied: 0, CollisionEnter: 1, EnterRadius: 1 });
    assert.equal(view.events.some(e => e.kind === MODIFIER_APPLIED), false);
    enqueueCommand(sim, { type: 'remove', object: 1 });
    advance(18);
    check(0, { Timer: 1, TagAdded: 1, TagRemoved: 0, AttributeChanged: 1, AttributeCrossed: 1,
      ModifierApplied: 1, CollisionExit: 1, ExitRadius: 1 });
    check(2, { Remove: 1, Split: 0 });
    check(4, { Remove: 1, Split: 1, Spawn: 1 });
    advance(24);
    check(0, { Tick: 2, TagRemoved: 1, AttributeChanged: 2, AttributeCrossed: 1, ModifierApplied: 1 });
    enqueueCommand(sim, { type: 'spawn', desc: { ...data.prefabs.Ball, position: [0,0.098,0] } });
    enqueueCommand(sim, { type: 'spawn', desc: { ...data.prefabs.Bridge, position: [2,2,0] } });
    advance(36);
    check(0, { CollisionEnter: 2, CollisionExit: 1, EnterRadius: 2, ExitRadius: 1, Timer: 2 });
    check(5, { Spawn: 1, Timer: 0 });
    enqueueCommand(sim, { type: 'impulse', object: view.pointObject[5], ix: 0, iy: 0.002, iz: 0, px: 0, py: 0.1, pz: 0 });
    advance(48);
    check(0, { Spawn: 1, Tick: 2, Timer: 2, TagAdded: 2, TagRemoved: 2, AttributeChanged: 4, AttributeCrossed: 2,
      ModifierApplied: 2, CollisionEnter: 2, CollisionExit: 2, EnterRadius: 2, ExitRadius: 2 });
    check(4, { Remove: 1, Split: 1 });
    check(8, { Remove: 1, Split: 1, Spawn: 1 });
    const log = JSON.parse(JSON.stringify(sim.commandLog));
    for (let i = 0; i < 100; i++) run(data, 'Test', copy => {
      replay(copy, log, hashes.length, step => assert.equal(hashState(step), hashes[step.tick - 1]));
    }, i % 2 ? { observeModifiers: ['OnTimer'], onShapeReady() {}, onAttributeChange() {}, onTagChange() {} } : {});
  });
});

test('触发器拒绝未知引用、无效参数和没有对应点的目标', () => {
  const input = example(friction, '', [{}]);
  for (const trigger of [
    'OnTagAdded(Missing)', 'OnAttributeChanged(Unknown)', 'OnModifierApplied(Missing)', 'OnTimer(0)',
    'OnEnterRadius(-1)', 'OnAttributeCrossed(Friction, 1, Invalid)', 'OnRemove',
  ]) assert.throws(() => compile(input + `rule Bad on ${trigger} { Friction = 1 }`), /example.ning.*Bad/);
  assert.throws(() => compile(input + 'rule Bad on OnAttributeCrossed(Friction, 1) { Friction = 1 }'), /example\.ning:\d+:\d+/);
  assert.throws(() => compile(input + 'rule Bad -> Other { Friction = 1 }'), /Other/);
});
