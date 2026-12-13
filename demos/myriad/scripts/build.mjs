// 万象守望的构建脚本。esbuild 和 @ningine/compiler 来自仓库根目录，three 来自 vendor/。
//
//   node demos/myriad/scripts/build.mjs            构建到 demos/myriad/dist/（压缩，可直接部署或发布）
//   node demos/myriad/scripts/build.mjs --serve    开发模式：监听源码与数据，本地服务器 http://localhost:8010/
//   node demos/myriad/scripts/build.mjs --data     只编译数据项目
//
// 产物：index.html、game.js、project.json（编译后的模拟数据）、rapier_wasm3d_bg.wasm

import { existsSync, watch } from 'node:fs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { compileProject, readProject } from '@ningine/compiler';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(here, '../..');
const out = join(here, 'dist');
const vendor = join(here, 'vendor/node_modules');
const rapierDir = join(root, 'node_modules/@dimforge/rapier3d-deterministic');
const WASM_FILE = 'rapier_wasm3d_bg.wasm';
const serve = process.argv.includes('--serve');

if (!existsSync(join(vendor, 'three'))) {
  console.error('缺少 three：请先运行 npm ci --prefix demos/myriad/vendor');
  process.exit(1);
}

// 与 scripts/build.mjs 相同：Rapier 的 wasm 由平台层实例化后注入（见 packages/core/physics.ts）
function rapierWasmPlugin() {
  return {
    name: 'rapier-wasm',
    setup(build) {
      build.onLoad({ filter: /[\\/]rapier3d-deterministic[\\/]rapier_wasm3d\.js$/ }, () => (
        { contents: 'export * from "./rapier_wasm3d_bg.js";', loader: 'js' }
      ));
    },
  };
}

async function compileData() {
  const data = compileProject(readProject(join(here, 'data')));
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'project.json'), JSON.stringify(data));
  const d = data.definitions;
  console.log(`数据 ✓ ${d.attributes.length} 属性 · ${d.tags.length} 标签 · ${d.materials.length} 材料 · ${d.modifiers.length} 规律 · ${Object.keys(data.prefabs).length} 预制体`);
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
  plugins: [rapierWasmPlugin()],
};

await compileData();
if (process.argv.includes('--data')) process.exit(0);
await copyFile(join(here, 'index.html'), join(out, 'index.html'));
await copyFile(join(rapierDir, WASM_FILE), join(out, WASM_FILE));

if (!serve) {
  await esbuild.build(options);
} else {
  const context = await esbuild.context(options);
  await context.watch();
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
