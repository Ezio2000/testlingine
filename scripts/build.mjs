// 构建脚本。
//   node scripts/build.mjs           构建一次
//   node scripts/build.mjs --serve   开发模式：监听改动 + 本地服务器
//
// 产物：
//   dist/web/   浏览器版：index.html + main.js + 渲染器模块 + project.json + WASM
//   dist/player/  无 DOM 的播放器和 WASM
//   dist/test/  测试包：determinism.mjs + simTest.mjs + rapier_wasm3d_bg.wasm

import { watch } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rapierDir = join(root, 'node_modules/@dimforge/rapier3d-deterministic');
const WASM_FILE = 'rapier_wasm3d_bg.wasm';
const SERVE_PORT = 8000;

// Rapier 包里的 rapier_wasm3d.js 会直接 `import ... from "./rapier_wasm3d_bg.wasm"`，
// 这只有部分打包器支持。这里把它替换成只转发胶水模块的导出，
// wasm 改由平台层实例化后交给 __wbg_set_wasm（见 packages/core/physics.ts）。
function rapierWasmPlugin() {
  return {
    name: 'rapier-wasm',
    setup(build) {
      let replaced = 0;
      build.onStart(() => {
        replaced = 0;
      });
      build.onLoad({ filter: /[\\/]rapier3d-deterministic[\\/]rapier_wasm3d\.js$/ }, () => {
        replaced++;
        return { contents: 'export * from "./rapier_wasm3d_bg.js";', loader: 'js' };
      });
      build.onEnd(() => {
        if (replaced !== 1) {
          return {
            errors: [{
              text: `rapier-wasm 插件应当恰好替换 1 次 rapier_wasm3d.js，实际 ${replaced} 次。` +
                'Rapier 的包结构可能变了，需要重新确认 wasm 的加载方式。',
            }],
          };
        }
      });
    },
  };
}

const common = {
  bundle: true,
  format: 'esm',
  target: 'es2022',
  sourcemap: true,
  logLevel: 'info',
  plugins: [rapierWasmPlugin()],
};

const rendererEntry = join(root, 'packages/renderer-webgl/index.ts');
const webOptions = {
  ...common,
  // 保持两个独立的 ESM 入口。浏览器通过 import map 按需加载渲染器。
  entryPoints: {
    main: join(root, 'packages/browser/index.ts'),
    'renderer-webgl': rendererEntry,
  },
  external: ['@ningine/renderer-webgl'],
  outdir: join(root, 'dist/web'),
  platform: 'browser',
};

const testOptions = {
  ...common,
  entryPoints: {
    core: join(root, 'packages/core/index.ts'),
    determinism: join(root, 'tests/determinismTest.ts'),
    simTest: join(root, 'tests/simTest.ts'),
  },
  outdir: join(root, 'dist/test'),
  outExtension: { '.js': '.mjs' },
  // neutral = 不假设 Node 或浏览器，同一份产物给 Node 和 Bun 跑。
  // neutral 下 esbuild 默认不读 package.json 的入口字段，要显式指定。
  platform: 'neutral',
  mainFields: ['module', 'main'],
};

async function bundle(dir, options) {
  await mkdir(join(root, dir), { recursive: true });
  await copyFile(join(rapierDir, WASM_FILE), join(root, dir, WASM_FILE));
  await esbuild.build(options);
}

async function web() {
  const { compileProject, readProject } = await import('@ningine/compiler');
  const index = process.argv.indexOf('--project');
  const directory = index === -1 ? 'demos/elements' : process.argv[index + 1];
  if (!directory) throw new Error('--project 需要目录');
  const custom = process.argv.includes('--custom-renderer');
  const out = join(root, custom ? 'dist/custom-renderer' : 'dist/web');
  async function compile() {
    const data = compileProject(readProject(directory));
    console.log(directory, '✓', data.scenes.map(s => s.name).join(', '));
    if (process.argv.includes('--validate')) return;
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'project.json'), JSON.stringify(data));
  }
  await compile();
  if (process.argv.includes('--validate')) return;
  const options = custom ? {
    ...common, entryPoints: { main: join(root, 'examples/custom-renderer.ts') },
    nodePaths: [join(root, 'demos/myriad/vendor/node_modules')], outdir: out, platform: 'browser',
  } : webOptions;
  const html = custom ? 'examples/custom-renderer.html' : 'packages/browser/index.html';
  await copyFile(join(root, html), join(out, 'index.html'));
  await copyFile(join(rapierDir, WASM_FILE), join(out, WASM_FILE));
  if (!process.argv.includes('--serve')) return esbuild.build(options);
  const context = await esbuild.context(options);
  await context.watch();
  let timer;
  watch(directory, { recursive: true }, (_, path) => {
    if (path && !path.endsWith('.jsonc')) return;
    clearTimeout(timer);
    timer = setTimeout(() => compile().catch(error => console.error(error.message)), 100);
  });
  const { port } = await context.serve({ servedir: out, port: SERVE_PORT });
  console.log(`http://localhost:${port}/`);
}

if (process.argv.includes('--test')) {
  await bundle('dist/test', testOptions);
} else if (process.argv.includes('--presets')) {
  const dir = join(root, 'presets');
  const { exports } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  await esbuild.build({
    ...common, plugins: [], splitting: true, platform: 'neutral',
    entryPoints: Object.fromEntries(Object.entries(exports).map(([key, path]) => [key.slice(2), join(dir, path)])),
    outdir: join(root, 'dist/presets'), outExtension: { '.js': '.mjs' },
    external: ['three', '@ningine/game', '@ningine/renderer-three'],
  });
} else if (process.argv.includes('--navigation') || process.argv.includes('--renderer-three')) {
  const pkg = process.argv.includes('--navigation') ? 'navigation' : 'renderer-three';
  await esbuild.build({
    ...common, plugins: [], entryPoints: [join(root, 'packages', pkg, 'index.ts')],
    outfile: join(root, 'dist', pkg, 'index.mjs'), platform: 'neutral',
    external: ['three', '@ningine/game'],
  });
} else if (process.argv.includes('--renderer-webgl')) {
  await esbuild.build({
    ...common, plugins: [], entryPoints: [rendererEntry],
    outfile: join(root, 'dist/web/renderer-webgl.js'), platform: 'browser',
  });
} else if (['--core', '--player', '--game'].some(flag => process.argv.includes(flag))) {
  const pkg = process.argv.includes('--player') ? 'player' : process.argv.includes('--game') ? 'game' : 'core';
  const dir = 'dist/' + pkg;
  await bundle(dir, {
    ...common, entryPoints: [join(root, 'packages', pkg, pkg === 'player' ? 'run.ts' : 'index.ts')],
    outfile: join(root, dir, 'index.mjs'), platform: 'neutral', mainFields: ['module', 'main'],
  });
} else {
  await web();
}
