// 万象守望的构建脚本。esbuild 和 @ningine/compiler 来自仓库根目录，three 来自 vendor/。
//
//   node demos/myriad/scripts/build.mjs            构建到 demos/myriad/dist/（压缩，可直接部署或发布）
//   node demos/myriad/scripts/build.mjs --serve    开发模式：监听源码与数据，本地服务器 http://localhost:8010/
//   node demos/myriad/scripts/build.mjs --data     只编译数据项目
//
// 产物：index.html、game.js、project.json（编译后的模拟数据）、rapier_wasm3d_bg.wasm

import { existsSync, watch } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { copyFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import * as esbuild from 'esbuild';
import { generateTypes } from '@ningine/compiler';
import { compileCatalog } from './content.mjs';
import { buildEngine, here } from './engine.mjs';

const out = join(here, 'dist');
const vendor = join(here, 'vendor/node_modules');
const serve = process.argv.includes('--serve');
const { alias, wasm } = await buildEngine();

async function compileData() {
  const { project: data, logic } = compileCatalog();
  // 直接用游戏的注册表检查行为依赖，不初始化 WASM 或图形环境。
  const core = pathToFileURL(alias['@ningine/core']).href;
  const { outputFiles } = await esbuild.build({
    entryPoints: [join(here, 'src/core/defs.ts')], alias: { '@ningine/core': core },
    external: [core], bundle: true, write: false, format: 'esm',
  });
  const { Defs } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  try { new Defs(data); } catch (error) { throw new Error(error.message); }
  await writeFile(join(out, 'project.json'), JSON.stringify(data));
  await writeFile(join(here, 'src/core/names.generated.ts'), generateTypes(data));
  const d = data.definitions;
  console.log(`数据 ✓ ${Object.keys(logic.tools).length} 装置 · ${Object.keys(logic.enemies).length} 敌人 · ${d.attributes.length} 属性 · ${d.tags.length} 标签 · ${d.materials.length} 材料 · ${d.modifiers.length} 规律 · ${Object.keys(data.prefabs).length} 预制体`);
}

await compileData();
if (process.argv.includes('--data')) process.exit(0);
if (!existsSync(join(vendor, 'three'))) {
  console.error('缺少 three：请先运行 npm ci --prefix demos/myriad/vendor');
  process.exit(1);
}
const options = {
  entryPoints: { game: join(here, 'src/main.ts') },
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  outdir: out,
  minify: !serve,
  sourcemap: serve,
  legalComments: 'none',
  logLevel: 'info',
  nodePaths: [vendor],
  define: { DEV: String(serve) },
  alias,
};

await copyFile(join(here, 'index.html'), join(out, 'index.html'));
await copyFile(wasm, join(out, basename(wasm)));

if (!serve) {
  await esbuild.build(options);
} else {
  const context = await esbuild.context(options);
  await context.watch();
  // esbuild 监听的是独立核心的产物。引擎源码改动时先更新这份产物。
  let engineTimer;
  watch(new URL('.', import.meta.resolve('@ningine/core')), (_, path) => {
    if (path && !path.endsWith('.ts')) return;
    clearTimeout(engineTimer);
    engineTimer = setTimeout(() => buildEngine().catch(error => console.error(error.message)), 100);
  });
  let timer;
  watch(join(here, 'data'), { recursive: true }, (_, path) => {
    if (path && !path.endsWith('.jsonc')) return;
    clearTimeout(timer);
    timer = setTimeout(() => compileData().catch(error => console.error(error.message)), 100);
  });
  watch(join(here, 'index.html'), () => copyFile(join(here, 'index.html'), join(out, 'index.html')).catch(() => {}));
  const { port } = await context.serve({ servedir: out, port: 8010 });
  console.log(`http://localhost:${port}/`);
}
