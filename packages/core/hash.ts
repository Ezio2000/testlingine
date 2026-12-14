// 状态哈希：用来校验不同设备、不同运行时上的模拟结果逐位一致。
// 算法是 FNV-1a（32 位）。按“数值的位”逐字节处理，不受设备字节序影响。

export const HASH_SEED = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** 按低字节到高字节的顺序混入一个 32 位整数。 */
export function hashInt(h: number, word: number): number {
  h = Math.imul(h ^ (word & 0xff), FNV_PRIME);
  h = Math.imul(h ^ ((word >>> 8) & 0xff), FNV_PRIME);
  h = Math.imul(h ^ ((word >>> 16) & 0xff), FNV_PRIME);
  return Math.imul(h ^ (word >>> 24), FNV_PRIME) >>> 0;
}

/** 把 values 前 count 个 float32 的二进制位混进哈希 h，返回新的哈希。 */
export function hashFloat32(h: number, values: Float32Array, count: number): number {
  const bits = new Uint32Array(values.buffer, values.byteOffset, count);
  return hashInts(h, bits, count);
}

/** 把 values 前 count 个整数（每个按 32 位）混进哈希 h，返回新的哈希。 */
export function hashInts(h: number, values: ArrayLike<number>, count: number): number {
  for (let i = 0; i < count; i++) h = hashInt(h, values[i]!);
  return h;
}

/** 8 位十六进制字符串 */
export function hashToHex(hash: number): string {
  return (hash >>> 0).toString(16).padStart(8, '0');
}
