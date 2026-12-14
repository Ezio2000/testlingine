// 多层格网。表面按输入顺序编号，高度不同的表面可占据同一格。
export interface Surface { x: number; y: number; z: number }
export interface Blocker { minX: number; maxX: number; minZ: number; maxZ: number; top: number; bottom: number }
export interface NavigationGrid<S extends Surface> {
  width: number;
  depth: number;
  surfaces: readonly S[];
  blockers?: readonly Blocker[];
  climb: number;
  drop: number;
  headroom: number;
  /** 小于此高度差的表面合并，默认仅合并重合表面。 */
  mergeHeight?: number;
  surfaceThickness?: number;
  /** 静态障碍的水平膨胀量和可以跨过的高度。 */
  clearance?: number;
  stepHeight?: number;
  /** 默认只计平面距离。 */
  edgeCost?(distance: number, rise: number): number;
  /** 分数越小越优先，返回 Infinity 跳过。默认取距脚底最近的格心。 */
  locateScore?(horizontal: number, above: number, sameCell: boolean): number;
}

export type NavNode<S extends Surface = Surface> = S & {
  id: number;
  out: number[];
  outCost: number[];
  into: number[];
};

export class Navigation<S extends Surface> {
  readonly nodes: NavNode<S>[] = [];
  readonly byCell: number[][];
  readonly width: number;
  readonly depth: number;
  private readonly blocked: Uint8Array;
  readonly valid: Uint8Array;
  readonly cost: Float32Array;
  readonly dist: Float32Array;
  readonly next: Int32Array;
  readonly goals: number[] = [];
  /** 每个格子上动态障碍物：底面高度、顶面高度、权重 */
  private obstacle: Float32Array;
  private heap: Int32Array;
  private readonly climb: number;
  private readonly locateScore: NavigationGrid<S>['locateScore'];
  version = 0;

  constructor(level: NavigationGrid<S>) {
    this.climb = level.climb;
    this.locateScore = level.locateScore;
    const { mergeHeight = 0, surfaceThickness = 0, clearance = 0, stepHeight = 0 } = level;
    if (!Number.isSafeInteger(level.width) || !Number.isSafeInteger(level.depth) || level.width < 1 || level.depth < 1) {
      throw new RangeError('导航网格尺寸无效');
    }
    this.width = level.width;
    this.depth = level.depth;
    this.byCell = Array.from({ length: this.width * this.depth }, () => []);
    for (const s of level.surfaces) {
      if (!Number.isInteger(s.x) || !Number.isInteger(s.z) || !Number.isFinite(s.y)) throw new RangeError('导航表面坐标无效');
      if (s.x < 0 || s.z < 0 || s.x >= this.width || s.z >= this.depth) continue;
      // 同一格子里高度几乎相同的表面只留一个
      const cell = this.byCell[s.z * this.width + s.x]!;
      if (cell.some(i => this.nodes[i]!.y === s.y || Math.abs(this.nodes[i]!.y - s.y) < mergeHeight)) continue;
      const node: NavNode<S> = {
        ...s, id: this.nodes.length, out: [], outCost: [], into: [],
      };
      this.nodes.push(node);
      cell.push(node.id);
    }
    for (const cell of this.byCell) cell.sort((a, b) => this.nodes[a]!.y - this.nodes[b]!.y);
    const n = this.nodes.length;
    this.valid = new Uint8Array(n);
    this.cost = new Float32Array(n);
    this.dist = new Float32Array(n);
    this.next = new Int32Array(n);
    this.heap = new Int32Array(n * 9 + 16);
    this.obstacle = new Float32Array(this.width * this.depth * 3);

    const blocked = this.blocked = new Uint8Array(n);
    for (const node of this.nodes) {
      // 头顶空间：同格更高的表面、静态障碍
      const cell = this.byCell[node.z * this.width + node.x]!;
      for (const other of cell) {
        const o = this.nodes[other]!;
        if (o.y > node.y && o.y - surfaceThickness < node.y + level.headroom) blocked[node.id] = 1;
      }
      for (const b of level.blockers ?? []) {
        const cx = node.x + 0.5, cz = node.z + 0.5;
        if (cx < b.minX - clearance || cx > b.maxX + clearance || cz < b.minZ - clearance || cz > b.maxZ + clearance) continue;
        if (b.top > node.y + stepHeight && b.bottom < node.y + level.headroom) blocked[node.id] = 1;
      }
    }
    for (const node of this.nodes) {
      if (blocked[node.id]) continue;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const x = node.x + dx, z = node.z + dz;
          if (x < 0 || z < 0 || x >= this.width || z >= this.depth) continue;
          for (const m of this.byCell[z * this.width + x]!) {
            const other = this.nodes[m]!;
            if (blocked[m]) continue;
            const dy = other.y - node.y;
            if (dy > this.climb || dy < -level.drop) continue;
            if (dx && dz && !(this.passable(node.x + dx, node.z, node.y, other.y, blocked) && this.passable(node.x, node.z + dz, node.y, other.y, blocked))) continue;
            const flat = dx && dz ? Math.SQRT2 : 1;
            const c = level.edgeCost?.(flat, dy) ?? flat;
            if (!Number.isFinite(Math.fround(c)) || c < 0) throw new RangeError('导航边代价无效 ' + node.id);
            node.out.push(m);
            node.outCost.push(c);
            other.into.push(node.id);
          }
        }
      }
    }
  }

  setGoals(matches: (node: NavNode<S>) => boolean): void {
    this.goals.length = 0;
    for (const node of this.nodes) if (!this.blocked[node.id] && matches(node)) this.goals.push(node.id);
  }

  private passable(x: number, z: number, y0: number, y1: number, blocked: Uint8Array): boolean {
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return false;
    return this.byCell[z * this.width + x]!.some(i => !blocked[i] && Math.abs(this.nodes[i]!.y - y0) <= this.climb && Math.abs(this.nodes[i]!.y - y1) <= this.climb);
  }

  /** 清空动态障碍，随后由 addObstacle 逐个登记 */
  resetObstacles(): void { this.obstacle.fill(0); }

  /** 登记一个占据 [x0,x1]×[z0,z1]、高度 [y0,y1] 的动态障碍 */
  addObstacle(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, weight: number): void {
    for (let z = Math.max(0, Math.floor(z0)); z <= Math.min(this.depth - 1, Math.floor(z1)); z++) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(this.width - 1, Math.floor(x1)); x++) {
        const k = (z * this.width + x) * 3;
        const o = this.obstacle;
        if (o[k + 2] === 0) { o[k] = y0; o[k + 1] = y1; o[k + 2] = weight; continue; }
        o[k] = Math.min(o[k]!, y0);
        o[k + 1] = Math.max(o[k + 1]!, y1);
        o[k + 2] = Math.max(o[k + 2]!, weight);
      }
    }
  }

  /** 从目标反向计算到达代价。返回 null 禁行，权重为零表示没有动态障碍。 */
  solve(costOf: (node: NavNode<S>, bottom: number, top: number, weight: number) => number | null): void {
    for (const node of this.nodes) {
      const k = (node.z * this.width + node.x) * 3;
      const cost = this.blocked[node.id] ? null : costOf(node, this.obstacle[k]!, this.obstacle[k + 1]!, this.obstacle[k + 2]!);
      this.valid[node.id] = cost === null ? 0 : 1;
      if (cost === null) continue;
      if (!Number.isFinite(Math.fround(cost)) || cost < 0) throw new RangeError('导航代价无效 ' + node.id);
      this.cost[node.id] = cost;
    }
    this.flow();
    this.version++;
  }

  private flow(): void {
    const n = this.nodes.length;
    const dist = this.dist, next = this.next;
    let heap = this.heap;
    dist.fill(Infinity);
    next.fill(-1);
    let size = 0;
    const push = (id: number) => {
      let i = size++;
      heap[i] = id;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (dist[heap[parent]!]! <= dist[id]!) break;
        heap[i] = heap[parent]!;
        i = parent;
      }
      heap[i] = id;
    };
    const pop = () => {
      const top = heap[0]!;
      const last = heap[--size]!;
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= size) break;
        if (child + 1 < size && dist[heap[child + 1]!]! < dist[heap[child]!]!) child++;
        if (dist[heap[child]!]! >= dist[last]!) break;
        heap[i] = heap[child]!;
        i = child;
      }
      heap[i] = last;
      return top;
    };
    for (const g of this.goals) {
      if (!this.valid[g]) continue;
      dist[g] = 0;
      push(g);
    }
    const done = new Uint8Array(n);
    while (size > 0) {
      const m = pop();
      if (done[m]) continue;
      done[m] = 1;
      const node = this.nodes[m]!;
      for (const from of node.into) {
        if (!this.valid[from] || done[from]) continue;
        const src = this.nodes[from]!;
        const k = src.out.indexOf(m);
        const d = dist[m]! + src.outCost[k]! + this.cost[m]!;
        if (d < dist[from]!) {
          dist[from] = d;
          next[from] = m;
          if (size === heap.length) {
            this.heap = new Int32Array(size * 2);
            this.heap.set(heap);
            heap = this.heap;
          }
          push(from);
        }
      }
    }
  }

  /** 在所在格及相邻八格中选择有效表面。 */
  locate(x: number, y: number, z: number, radius = 0): number {
    const fx = Math.floor(x), fz = Math.floor(z);
    let best = -1, bestScore = Infinity;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = fx + dx, cz = fz + dz;
        if (cx < 0 || cz < 0 || cx >= this.width || cz >= this.depth) continue;
        for (const id of this.byCell[cz * this.width + cx]!) {
          if (!this.valid[id]) continue;
          const node = this.nodes[id]!;
          const below = y - radius - node.y;
          const h = Math.hypot(cx + 0.5 - x, cz + 0.5 - z);
          const score = this.locateScore?.(h, below, !dx && !dz) ?? Math.hypot(h, below);
          if (score < bestScore) { bestScore = score; best = id; }
        }
      }
    }
    return best;
  }

  /** 从某个格子出发的当前路线（用于在地面上绘制路线提示） */
  route(x: number, z: number, y: number, limit = 200): NavNode<S>[] {
    let id = this.locate(x + 0.5, y, z + 0.5);
    const out: NavNode<S>[] = [];
    const seen = new Set<number>();
    while (id >= 0 && out.length < limit && !seen.has(id)) {
      seen.add(id);
      out.push(this.nodes[id]!);
      id = this.next[id]!;
    }
    return out;
  }
}
