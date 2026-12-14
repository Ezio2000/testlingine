// 检查打包器实际遍历和输出的模块。第三方运行时作为外部依赖，根工作区无需安装 Three.js。
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { compileCatalog } from '../demos/myriad/scripts/content.mjs';

async function check(entry, { physics = false, renderer = false, presets = [] } = {}) {
  const { metafile } = await build({
    entryPoints: [entry], bundle: true, write: false, metafile: true, format: 'esm', target: 'es2022',
    external: ['three', '*.wasm'], define: { DEV: 'false' },
  });
  const inputs = Object.keys(metafile.inputs);
  for (const file of inputs) {
    if (/dist\/catalog\/display\//.test(file)) assert.ok(renderer || entry.endsWith('/ui/hud.ts'), entry + ' 引入了实体表现资源');
    if (/dist\/catalog\/logic\//.test(file)) assert.ok(physics, entry + ' 引入了实体玩法数据');
  }
  const outputs = Object.values(metafile.outputs);
  const used = outputs.flatMap(o => Object.keys(o.inputs).filter(file => o.inputs[file].bytesInOutput > 0));
  const modules = files => new Set(files.filter(file => file.startsWith('presets/')).map(file => file.split('/')[1]));
  const simulates = files => files.some(file => /^(packages\/(core|game)\/|node_modules\/@dimforge\/)/.test(file));
  const renders = files => files.some(file => file.startsWith('packages/renderer-'));
  assert.equal(simulates(inputs), physics, entry + ' 物理依赖越界');
  assert.equal(simulates(used), physics, entry + ' 物理产物不符');
  assert.equal(renders(inputs), renderer, entry + ' 渲染依赖越界');
  assert.equal(renders(used), renderer, entry + ' 渲染产物不符');
  if (!renderer) assert.ok(outputs.every(o => o.imports.every(i => !i.path.startsWith('three'))), entry);
  if (presets.length === 0) assert.deepEqual([...modules(inputs)], [], entry + ' 引入了预设');
  assert.deepEqual([...modules(used)].sort(), presets, entry + ' 预设产物不符');
  console.log(entry, '模拟', physics, '渲染', renderer, '预设', [...modules(used)].sort().join(', ') || '无');
}

await check('packages/game/index.ts', { physics: true });
await check('presets/behaviors/index.ts', { physics: true, presets: ['behaviors'] });
compileCatalog();
await check('demos/myriad/src/headless.ts', { physics: true, presets: ['behaviors'] });
await check('packages/renderer-three/index.ts', { renderer: true });
await check('presets/materials/index.ts', { renderer: true, presets: ['materials'] });
await check('presets/audio/index.ts', { presets: ['audio'] });
await check('examples/custom-renderer.ts', { physics: true, renderer: true });
await check('demos/myriad/src/ui/hud.ts');
await check('demos/myriad/src/ui/audio.ts', { presets: ['audio'] });
await check('demos/myriad/src/render/view.ts', {
  renderer: true, presets: ['controls', 'effects', 'geometry', 'materials', 'terrain', 'vegetation'],
});
await check('demos/myriad/src/main.ts', {
  physics: true, renderer: true,
  presets: ['audio', 'behaviors', 'controls', 'effects', 'geometry', 'lighting', 'materials', 'terrain', 'vegetation'],
});
