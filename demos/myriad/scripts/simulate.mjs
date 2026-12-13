// 无头模拟：把 src/headless.ts 打包给 Node 运行，用机器人玩家跑关卡并输出统计。
//   node demos/myriad/scripts/simulate.mjs [关卡id...] [--idle] [--minutes 8]
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { compileProject, readProject } from '@ningine/compiler';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(here, '../..');
const out = join(here, 'dist/test/headless.mjs');
await mkdir(dirname(out), { recursive: true });
await esbuild.build({
  entryPoints: [join(here, 'src/headless.ts')], bundle: true, format: 'esm', platform: 'neutral',
  mainFields: ['module', 'main'], target: 'es2022', outfile: out, logLevel: 'warning',
  nodePaths: [join(here, 'vendor/node_modules')], define: { DEV: 'false' },
  plugins: [{ name: 'rapier-wasm', setup(b) {
    b.onLoad({ filter: /[\\/]rapier3d-deterministic[\\/]rapier_wasm3d\.js$/ }, () => ({ contents: 'export * from "./rapier_wasm3d_bg.js";', loader: 'js' }));
  } }],
});
if (process.argv.includes('--trace')) globalThis.TRACE = true;
const { runHeadless } = await import(pathToFileURL(out).href);
const args = process.argv.slice(2);
const minutes = args.includes('--minutes') ? Number(args[args.indexOf('--minutes') + 1]) : 8;
const levels = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--minutes');
const project = compileProject(readProject(join(here, 'data')));
const wasm = readFileSync(join(root, 'node_modules/@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm'));
await runHeadless(project, wasm, { levels, idle: args.includes('--idle'), minutes, log: s => console.log(s) });
