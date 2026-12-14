// npm run example。只读 JSONC 源项目，通过游戏接口生成一根火炬并加热它。
import { readFileSync } from 'node:fs';
import { compileProject, readProject } from '@ningine/compiler';
import { Game, initPhysics, RAPIER_WASM_FILE, OBJECT_SPAWNED, MODIFIER_APPLIED } from '../dist/game/index.mjs';

const wasm = readFileSync(new URL('../dist/game/' + RAPIER_WASM_FILE, import.meta.url));
await initPhysics(async imports => (await WebAssembly.instantiate(wasm, imports)).instance.exports);
const data = compileProject(readProject('demos/elements'));
const game = new Game(data, {
  scene: 'Torches',
  observeModifiers: ['HeatRadiation'],
  onTagChange(point, tag, present) {
    if (tag === 'Burning') console.log(point, present ? '点燃' : '熄灭');
  },
});
try {
  game.spawn('Torch', { position: [1.1, 0, 0], requestId: 1 });
  let transfers = 0;
  for (let i = 0; i < 60; i++) {
    game.step();
    for (const e of game.view.events) {
      if (e.kind === OBJECT_SPAWNED && e.requestId === 1) {
        const head = e.points[game.defs.part('Torch', 'head')];
        game.setAttribute(head, 'Temperature', 500);
      }
      if (e.kind === MODIFIER_APPLIED && e.modifier === 'HeatRadiation') transfers++;
    }
  }
  console.log('热辐射次数', transfers, '状态哈希', game.hash());
} finally {
  game.destroy();
}
