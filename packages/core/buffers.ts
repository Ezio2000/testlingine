/** 容量按倍数增长。活跃点编号可能一次跨过多档。 */
export function nextCapacity(current: number, minimum: number): number {
  let capacity = Math.max(1, current * 2);
  while (capacity < minimum) capacity *= 2;
  return capacity;
}

/** 保留元素类型和原有数据。只在容量不足时调用。 */
export function growBuffer<T extends Int32Array | Uint32Array | Uint8Array | Float32Array>(old: T, minimum = 0): T {
  const next = new (old.constructor as new (n: number) => T)(nextCapacity(old.length, minimum));
  next.set(old);
  return next;
}
