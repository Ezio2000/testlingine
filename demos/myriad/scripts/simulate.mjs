// 无头模拟：把 src/headless.ts 打包给 Node 运行，按布置跑关卡并输出统计。
//   node demos/myriad/scripts/simulate.mjs [关卡id...]              参考布置（必须赢）
//   node demos/myriad/scripts/simulate.mjs [关卡id...] --idle       什么都不摆（必须输）
//   node demos/myriad/scripts/simulate.mjs [关卡id...] --search 12  搜索一份能赢的布置
//   其他参数：--minutes 7  --seed 1  --trace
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
const value = (flag, d) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) : d);
const minutes = value('--minutes', 7);
const tries = value('--search', 0);
const seed = value('--seed', 1);
const levels = args.filter((a, i) => !a.startsWith('--') && !['--minutes', '--search', '--seed'].includes(args[i - 1]));
const mode = tries > 0 ? 'search' : args.includes('--idle') ? 'idle' : 'solution';
const project = compileProject(readProject(join(here, 'data')));
const wasm = readFileSync(join(root, 'node_modules/@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm'));
await runHeadless(project, wasm, { levels, mode, tries, minutes, seed, log: s => console.log(s) });
