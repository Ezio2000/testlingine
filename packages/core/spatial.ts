// 点的空间查询：“某个位置附近有哪些点”。用均匀分桶加速，避免每次遍历所有点。
//
// 规矩（README 里也有）：
//   1. 坐标是连续的。分桶只是缩小查找范围的索引，位置不会被对齐到桶上。
//   2. 结果按真实距离过滤：点算不算“在附近”只看它到查询位置的距离，和它在哪个桶无关。
//   3. 结果按点编号升序返回。
//   4. 改变桶的大小不改变任何结果，只影响快慢。
//
// 第 4 条靠这两点保证：
//   - 判断“在不在半径内”的算式只有一处（within），和桶的大小无关；
//   - 桶只负责给出候选。候选范围在半径外又多留了一圈余量（远大于浮点误差），
//     所以凡是能通过 within 的点一定在候选里。

import { growBuffer, nextCapacity } from './buffers';

export interface SpatialIndex {
  /** 桶的边长 */
  readonly cellSize: number;
  /** 上次 rebuild 时的点数 */
  count: number;
  /** 点的世界坐标，下标是点编号。由调用方在 rebuild 之前填好。 */
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** 点是否参与查询（0 / 1）。由调用方在 rebuild 之前填好。 */
  included: Uint8Array;

  // ---- 内部 ----
  /** 每个点所在桶的整数坐标 */
  cellX: Int32Array;
  cellY: Int32Array;
  cellZ: Int32Array;
  /** 哈希表：slotStart[s]..slotStart[s+1] 是 items 里落在槽 s 的点 */
  slotStart: Int32Array;
  /** 点编号，按槽分组，组内升序 */
  items: Int32Array;
  mask: number;
  /** 查询结果的暂存区 */
  found: Int32Array;
}

function pointBuffers(capacity: number) {
  return {
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    z: new Float64Array(capacity),
    included: new Uint8Array(capacity),
    cellX: new Int32Array(capacity),
    cellY: new Int32Array(capacity),
    cellZ: new Int32Array(capacity),
    items: new Int32Array(capacity),
  };
}

export function createSpatialIndex(cellSize: number, capacity = 256): SpatialIndex {
  if (!(cellSize > 0)) throw new Error('spatial: 桶的边长必须大于 0');
  return {
    cellSize,
    count: 0,
    ...pointBuffers(capacity),
    slotStart: new Int32Array(2),
    mask: 0,
    found: new Int32Array(64),
  };
}

/** 保证能放下 count 个点。在填坐标之前调用。 */
export function reserve(index: SpatialIndex, count: number): void {
  if (count <= index.x.length) return;
  // 调用方随后会重填坐标并重建桶，无需复制旧数据。
  Object.assign(index, pointBuffers(nextCapacity(index.x.length, count)));
}

function slotOf(cx: number, cy: number, cz: number, mask: number): number {
  return (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & mask;
}

/** 按 x / y / z / included 里前 count 个点的当前内容重建索引。 */
export function rebuild(index: SpatialIndex, count: number): void {
  index.count = count;

  // 槽数取不小于 2 * count 的 2 的幂
  let slots = 16;
  while (slots < count * 2) slots *= 2;
  if (index.slotStart.length !== slots + 1) index.slotStart = new Int32Array(slots + 1);
  else index.slotStart.fill(0);
  index.mask = slots - 1;

  const { cellSize, x, y, z, included, cellX, cellY, cellZ, slotStart, items, mask } = index;

  // 第一遍：算出每个点的桶，统计每个槽有多少点
  for (let point = 0; point < count; point++) {
    if (included[point] !== 1) continue;
    const cx = Math.floor(x[point]! / cellSize);
    const cy = Math.floor(y[point]! / cellSize);
    const cz = Math.floor(z[point]! / cellSize);
    cellX[point] = cx;
    cellY[point] = cy;
    cellZ[point] = cz;
    slotStart[slotOf(cx, cy, cz, mask) + 1]!++;
  }
  // 前缀和 → 每个槽的起始位置
  for (let slot = 0; slot < slots; slot++) slotStart[slot + 1]! += slotStart[slot]!;
  // 第二遍：按点编号升序填入，所以槽内也是升序
  const cursor = slotStart.slice(0, slots);
  for (let point = 0; point < count; point++) {
    if (included[point] !== 1) continue;
    const slot = slotOf(cellX[point]!, cellY[point]!, cellZ[point]!, mask);
    items[cursor[slot]!++] = point;
  }
}

/** 点 point 是否在以 (cx, cy, cz) 为心、半径平方为 radiusSquared 的球内。唯一的判定算式。 */
function within(index: SpatialIndex, point: number, cx: number, cy: number, cz: number, radiusSquared: number): boolean {
  const dx = index.x[point]! - cx;
  const dy = index.y[point]! - cy;
  const dz = index.z[point]! - cz;
  return dx * dx + dy * dy + dz * dz <= radiusSquared;
}

function push(index: SpatialIndex, n: number, point: number): number {
  if (n === index.found.length) index.found = growBuffer(index.found);
  index.found[n] = point;
  return n + 1;
}

/**
 * 找出到 (cx, cy, cz) 的距离不超过 radius 的点，按点编号升序写进 out，返回写入的个数。
 * exclude 是要排除的点编号（通常是发起查询的点自己），不排除就传 -1。
 * 结果多于 out 能放下的数量时，保留编号最小的那些（先排序，后截断）。
 */
export function queryRadius(
  index: SpatialIndex,
  cx: number, cy: number, cz: number,
  radius: number,
  exclude: number,
  out: Int32Array,
): number {
  const { cellSize, count, included } = index;
  const radiusSquared = radius * radius;
  let n = 0;

  // 候选范围比半径多留一圈余量，保证不会因为浮点舍入漏掉刚好在边界上的点
  const reach = radius * 1.0001 + 1e-6;
  const minX = Math.floor((cx - reach) / cellSize);
  const maxX = Math.floor((cx + reach) / cellSize);
  const minY = Math.floor((cy - reach) / cellSize);
  const maxY = Math.floor((cy + reach) / cellSize);
  const minZ = Math.floor((cz - reach) / cellSize);
  const maxZ = Math.floor((cz + reach) / cellSize);
  const cells = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);

  if (cells >= count || !Number.isSafeInteger(cells) || minX < -2147483648 || maxX > 2147483647 ||
      minY < -2147483648 || maxY > 2147483647 || minZ < -2147483648 || maxZ > 2147483647) {
    // 要看的桶比点还多（半径远大于桶）：直接扫所有点更快，结果一样
    for (let point = 0; point < count; point++) {
      if (included[point] !== 1 || point === exclude) continue;
      if (within(index, point, cx, cy, cz, radiusSquared)) n = push(index, n, point);
    }
  } else {
    const { cellX, cellY, cellZ, slotStart, items, mask } = index;
    for (let ix = minX; ix <= maxX; ix++) {
      for (let iy = minY; iy <= maxY; iy++) {
        for (let iz = minZ; iz <= maxZ; iz++) {
          const slot = slotOf(ix, iy, iz, mask);
          const end = slotStart[slot + 1]!;
          for (let i = slotStart[slot]!; i < end; i++) {
            const point = items[i]!;
            // 不同的桶可能落进同一个槽：只认真正属于这个桶的点，这样每个点只会被看到一次
            if (cellX[point] !== ix || cellY[point] !== iy || cellZ[point] !== iz) continue;
            if (point === exclude) continue;
            if (within(index, point, cx, cy, cz, radiusSquared)) n = push(index, n, point);
          }
        }
      }
    }
    // 按桶遍历得到的顺序和桶的大小有关，所以必须排序（类型化数组的 sort 是数值升序）
    index.found.subarray(0, n).sort();
  }

  const written = Math.min(n, out.length);
  for (let i = 0; i < written; i++) out[i] = index.found[i]!;
  return written;
}
