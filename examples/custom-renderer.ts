// npm run example:three。只用几何体和纯色材质，按当前温度给火炬头分组。
import { Game, initPhysics, PHYSICS_HZ, RAPIER_WASM_FILE } from '@ningine/game';
import { PartMeshes, RenderStage, geometry } from '@ningine/renderer-three';
import { MeshBasicMaterial } from 'three';

const wasm = await (await fetch(RAPIER_WASM_FILE)).arrayBuffer();
await initPhysics(async imports => (await WebAssembly.instantiate(wasm, imports as WebAssembly.Imports)).instance.exports);
const game = new Game(await (await fetch('project.json')).json(), { scene: 'Torches' });
const canvas = document.querySelector('canvas')!;
const button = document.querySelector('button')!;
const stage = new RenderStage(canvas, undefined, { antialias: true });
stage.renderer.setClearColor(0x1c2638);
stage.camera.position.set(0, 1.4, 2.55);
stage.camera.lookAt(0, 0.86, 0);
const stand = geometry.roundedBox(), head = geometry.sphere();
const parts = new PartMeshes(stage.scene, key => ({
  geometry: () => key === 'stand' ? stand : head,
  material: () => new MeshBasicMaterial({ color: key === 'stand' ? 0x859ab7 : key === 'hot' ? 0xff9238 : 0x76dbd3 }),
}));

function draw() {
  stage.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio);
  parts.rebind();
  parts.sync(game, 1, p => {
    if (game.view.pointShape(p).kind === 'box') return 'stand';
    return (game.attribute(p, 'Temperature') ?? 0) >= 150 ? 'hot' : 'cold';
  });
  stage.draw();
  document.querySelector('output')!.value = `${game.view.tick} 步 · ${game.hash()}`;
}

button.onclick = () => {
  for (let i = 0; i < PHYSICS_HZ; i++) game.step();
  draw();
};
button.disabled = false;
addEventListener('resize', draw);
addEventListener('pagehide', e => {
  if (e.persisted) return;
  removeEventListener('resize', draw);
  parts.dispose();
  stand.dispose();
  head.dispose();
  stage.dispose();
  game.destroy();
});
draw();
