// 用独立包运行 JSONC 项目的场景。标准输出只写一行 JSON，便于脚本比较。
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { compileProject, readProject } from '@ningine/compiler';
import { Game, runSteps, initPhysics, MODIFIER_APPLIED, RAPIER_WASM_FILE } from '../dist/game/index.mjs';

const { values } = parseArgs({ options: {
  project: { type: 'string', default: 'demos/elements' },
  scene: { type: 'string' },
  steps: { type: 'string', default: '600' },
  observe: { type: 'string', multiple: true },
  'expect-hash': { type: 'string' },
} });
const steps = Number(values.steps);
if (!/^\d+$/.test(values.steps) || !Number.isSafeInteger(steps)) throw new Error('--steps 需要非负安全整数');
const project = compileProject(readProject(values.project));
const wasm = readFileSync(new URL('../dist/game/' + RAPIER_WASM_FILE, import.meta.url));
await initPhysics(async imports => (await WebAssembly.instantiate(wasm, imports)).instance.exports);
const game = new Game(project, { scene: values.scene, observeModifiers: values.observe });
try {
  const events = Object.create(null);
  runSteps(game, steps, {
    afterStep({ view }) {
      for (const e of view.events) {
        const key = e.kind === MODIFIER_APPLIED ? e.kind + '.' + e.modifier : e.kind;
        events[key] = (events[key] ?? 0) + 1;
      }
    },
  });
  const hash = game.hash();
  console.log(JSON.stringify({ scene: game.log.scene, tick: game.view.tick, hash, liveObjects: game.view.liveObjectCount, events }));
  if (values['expect-hash'] !== undefined && values['expect-hash'] !== hash) {
    throw new Error('状态哈希不一致，预期 ' + values['expect-hash'] + '，得到 ' + hash);
  }
} finally {
  game.destroy();
}
