// 活跃列表：记录“状态正在变化”的点，规律步只遍历它们，而不是所有点。
//
// 遍历顺序固定为点编号升序。顺序只取决于“当前哪些点活跃”，
// 和它们加入、离开的先后无关，所以以后做存档或回滚不需要额外保存顺序。
//
// 用法：每个规律步开头调用一次 normalize()，之后遍历 ids[0..count)。
// 规律步进行中新激活的点排在 count 之后，要到下一个规律步才会被遍历到；
// 进行中被移出的点用 isActive() 可以查出来。

import { growBuffer } from './buffers';
import { hashInt } from './hash';

export interface ActiveList {
  /** 活跃点编号。normalize() 之后，前 count 个是升序且无重复的。 */
  ids: Int32Array;
  /** 上一次 normalize() 时的活跃点数 */
  count: number;
  /** ids 里实际写入的条目数（包含 normalize 之后新加入的） */
  length: number;
  /** member[点编号] = 1 表示活跃 */
  member: Uint8Array;
  /** normalize() 之后有没有增删 */
  dirty: boolean;
}

export function createActiveList(capacity = 256): ActiveList {
  return {
    ids: new Int32Array(capacity),
    count: 0,
    length: 0,
    member: new Uint8Array(capacity),
    dirty: false,
  };
}

export function isActive(list: ActiveList, point: number): boolean {
  return point < list.member.length && list.member[point] === 1;
}

/** 只校验成员资格。尚未扩容到的点也按不活跃处理。 */
export function hashActive(h: number, list: ActiveList, pointCount: number): number {
  for (let point = 0; point < pointCount; point++) h = hashInt(h, isActive(list, point) ? 1 : 0);
  return h;
}

export function activate(list: ActiveList, point: number): void {
  if (point >= list.member.length) list.member = growBuffer(list.member, point + 1);
  if (list.member[point] === 1) return;
  list.member[point] = 1;
  if (list.length === list.ids.length) list.ids = growBuffer(list.ids);
  list.ids[list.length++] = point;
  list.dirty = true;
}

/** 把点移出活跃列表。条目在下一次 normalize() 时才真正清掉。 */
export function deactivate(list: ActiveList, point: number): void {
  if (!isActive(list, point)) return;
  list.member[point] = 0;
  list.dirty = true;
}

/** 清掉已移出的点、去重、按点编号升序排序。每个规律步开头调用一次。 */
export function normalize(list: ActiveList): void {
  if (!list.dirty) return;
  // 类型化数组的 sort() 不传比较函数就是按数值升序
  const ids = list.ids.subarray(0, list.length).sort();
  let kept = 0;
  let previous = -1;
  for (let i = 0; i < ids.length; i++) {
    const point = ids[i]!;
    // 移出后又加入的点会在 ids 里出现两次，这里去重
    if (point === previous || list.member[point] !== 1) continue;
    ids[kept++] = point;
    previous = point;
  }
  list.count = kept;
  list.length = kept;
  list.dirty = false;
}
