// sim 的行为测试：活跃列表、规律、事件、输入命令、只读查询。
// 测试内容在 tests/simTest.ts，这里只负责加载 wasm、运行、打印结果。
//
//   node scripts/build.mjs --test && node scripts/test-sim.mjs

import { runSimTests } from '../dist/test/simTest.mjs';
import { instantiate } from './test-wasm.mjs';

const results = await runSimTests(instantiate);

for (const result of results) {
  console.log(`${result.ok ? '  ok  ' : 'FAIL  '}${result.name}`);
  if (!result.ok) console.log(`      ${result.detail}`);
}

const failed = results.filter((result) => !result.ok).length;
if (failed > 0) {
  console.error(`\n失败：${results.length} 项里有 ${failed} 项没通过`);
  process.exit(1);
}
console.log(`\n通过：${results.length} 项全部通过`);
