// 网页和无头模拟都使用仓库的独立核心构建，由它负责 Rapier 胶水与 WASM 的配套。
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

export const here = fileURLToPath(new URL('../', import.meta.url));

export async function buildEngine() {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  execFileSync(process.execPath, ['scripts/build.mjs', '--core'], { cwd: root, stdio: 'inherit' });
  const dir = join(root, 'dist/core');
  const entry = join(dir, 'index.mjs');
  const { RAPIER_WASM_FILE } = await import(pathToFileURL(entry).href);
  return { alias: { '@ningine/core': entry }, wasm: join(dir, RAPIER_WASM_FILE) };
}

export async function buildHeadless(name, options) {
  const { alias, wasm } = await buildEngine();
  const outfile = join(here, 'dist/test', name + '.mjs');
  await build({
    bundle: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'],
    nodePaths: [join(here, 'vendor/node_modules')], alias, outfile, ...options,
  });
  return { wasm, module: await import(pathToFileURL(outfile).href) };
}
