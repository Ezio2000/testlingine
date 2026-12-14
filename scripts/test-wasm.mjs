import { readFile } from 'node:fs/promises';

export async function instantiate(imports) {
  const bytes = await readFile(new URL('../dist/test/rapier_wasm3d_bg.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes, imports);
  return instance.exports;
}
