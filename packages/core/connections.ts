// 连接表：哪两个点连在一起。
//
// 连接只有“存在”和“不存在”两种状态，没有强度；它只能随着一端的点被移除而消失，
// 不能单独断开，也不会新增（除了生成物体的时候）。
// 连接编号按创建顺序分配，不回收。

import { growBuffer } from './buffers';
import { hashInt, hashInts } from './hash';

export interface ConnectionStore {
  /** 创建过的连接总数（含已消失的） */
  count: number;
  /** 两端的点编号，a < b */
  a: Int32Array;
  b: Int32Array;
  /** 连接是否还在（0 / 1） */
  alive: Uint8Array;
  /** byPoint[点编号] = 这个点上的连接编号（含已消失的），升序 */
  byPoint: number[][];
}

export function createConnectionStore(capacity = 256): ConnectionStore {
  return {
    count: 0,
    a: new Int32Array(capacity),
    b: new Int32Array(capacity),
    alive: new Uint8Array(capacity),
    byPoint: [],
  };
}

/** 只校验连接本身，byPoint 可以从端点重建。 */
export function hashConnections(h: number, store: ConnectionStore): number {
  const n = store.count;
  h = hashInt(h, n);
  h = hashInts(h, store.a, n);
  h = hashInts(h, store.b, n);
  return hashInts(h, store.alive, n);
}

function connectionsOf(store: ConnectionStore, point: number): number[] {
  while (store.byPoint.length <= point) store.byPoint.push([]);
  return store.byPoint[point]!;
}

/** 新增一条连接。两端的顺序无所谓。返回连接编号。 */
export function addConnection(store: ConnectionStore, p: number, q: number): number {
  if (store.count === store.a.length) {
    store.a = growBuffer(store.a);
    store.b = growBuffer(store.b);
    store.alive = growBuffer(store.alive);
  }
  const id = store.count++;
  store.a[id] = p < q ? p : q;
  store.b[id] = p < q ? q : p;
  store.alive[id] = 1;
  connectionsOf(store, p).push(id);
  connectionsOf(store, q).push(id);
  return id;
}

/** 点被移除时调用：它上面的连接全部消失。 */
export function removeConnectionsOf(store: ConnectionStore, point: number): void {
  const list = store.byPoint[point];
  if (list === undefined) return;
  for (let i = 0; i < list.length; i++) store.alive[list[i]!] = 0;
}

/**
 * 把一组点按“还在的连接”分成连通的几块。
 * points 必须是升序的。返回的每一块内部按点编号升序，块与块之间按各自最小的点编号升序——
 * 所以第一块一定包含 points[0]。结果只取决于点和连接，和连接的创建顺序无关。
 */
export function connectedGroups(store: ConnectionStore, points: readonly number[]): number[][] {
  const pending = new Set<number>(points);
  const groups: number[][] = [];
  for (let i = 0; i < points.length; i++) {
    const start = points[i]!;
    if (!pending.delete(start)) continue; // 已经归到前面某一块里了
    const group = [start];
    // group 同时当队列用
    for (let head = 0; head < group.length; head++) {
      const point = group[head]!;
      const list = store.byPoint[point];
      if (list === undefined) continue;
      for (let k = 0; k < list.length; k++) {
        const connection = list[k]!;
        if (store.alive[connection] !== 1) continue;
        const other = store.a[connection] === point ? store.b[connection]! : store.a[connection]!;
        if (pending.delete(other)) group.push(other);
      }
    }
    group.sort((x, y) => x - y);
    groups.push(group);
  }
  return groups;
}
