// 确定性测试：固定场景跑 600 步，输出模拟状态的哈希。
// 分别用 Node 和 Bun 跑，要求两边输出完全相同，并且和基准值一致。
// 基准值是 tests/determinism.ts 里的 GOLDEN。
//
//   node scripts/build.mjs --test && node scripts/test-determinism.mjs
//
// 内部用法：`<node|bun> scripts/test-determinism.mjs --run` 在当前运行时里跑一遍并打印结果。

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GOLDEN, runDeterminism } from '../dist/test/determinism.mjs';
import { instantiate } from './test-wasm.mjs';

if (process.argv.includes('--run')) {
  const result = await runDeterminism(instantiate);
  console.log(result.lines.join('\n'));
} else {
  const self = fileURLToPath(import.meta.url);
  const runtimes = [
    { name: 'node', command: process.execPath, versionArgs: ['--version'] },
    { name: 'bun', command: 'bun', versionArgs: ['--version'] },
  ];

  const outputs = [];
  for (const runtime of runtimes) {
    const version = spawnSync(runtime.command, runtime.versionArgs, { encoding: 'utf8' });
    if (version.error || version.status !== 0) {
      console.error(`失败：找不到 ${runtime.name}。这个测试需要 Node 和 Bun 都已安装。`);
      process.exit(1);
    }
    const run = spawnSync(runtime.command, [self, '--run'], { encoding: 'utf8' });
    if (run.error || run.status !== 0) {
      console.error(`失败：在 ${runtime.name} 上运行出错\n${run.stderr || run.error}`);
      process.exit(1);
    }
    const output = run.stdout.trim();
    console.log(`--- ${runtime.name} ${version.stdout.trim()} ---\n${output}\n`);
    outputs.push({ name: runtime.name, output });
  }

  const [first, second] = outputs;
  if (first.output !== second.output) {
    console.error(`失败：${first.name} 和 ${second.name} 的输出不一致`);
    process.exit(1);
  }

  const lines = first.output.split('\n');
  const rapier = /^rapier (\S+)/.exec(lines[0])?.[1];
  const hash = /^final\s+(\S+)/.exec(lines[lines.length - 1])?.[1];
  if (rapier !== GOLDEN.rapier || hash !== GOLDEN.hash) {
    console.error(
      `失败：和基准值不一致\n` +
        `  基准： rapier ${GOLDEN.rapier}  hash ${GOLDEN.hash}\n` +
        `  实际： rapier ${rapier}  hash ${hash}\n` +
        `如果这个变化是有意的（升级了 Rapier、改了调试场景等），请更新 tests/determinism.ts 里的 GOLDEN。`,
    );
    process.exit(1);
  }

  console.log(`通过：${first.name} 和 ${second.name} 输出一致，且与基准值相同（hash ${hash}）`);
}
