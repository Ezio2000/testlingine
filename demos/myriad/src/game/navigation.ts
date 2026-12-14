// 多层导航：每个可站立表面是一个节点（同一格子里可以有桥面和桥下的地面）。
// 每半秒根据模拟的当前状态重算一次代价和流场：桥板烧断、冰面融化、草地着火、
// 河面结冰、玩家砌的墙……敌人的路线都会随之改变。没有固定路线。
import type { SimView } from '@ningine/core';
import type { Defs } from '../core/defs';
import type { BuiltLevel, Surface } from '../levels/types';

const CLIMB = 1.1;
const DROP = 3.2;
const HEADROOM = 1.0;

export interface NavNode extends Surface {
  id: number;
  out: number[];
  outCost: number[];
  into: number[];
  /** 支撑点在世界中的原始位置（动态支撑的位移检测） */
  ox: number; oy: number; oz: number;
}

export class Nav {
  readonly nodes: NavNode[] = [];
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
  private pos = [0, 0, 0];
  version = 0;

  constructor(readonly level: BuiltLevel, private defs: Defs, view: SimView) {
    this.width = level.width;
    this.depth = level.depth;
    this.byCell = Array.from({ length: this.width * this.depth }, () => []);
    for (const s of level.surfaces) {
      if (s.x < 0 || s.z < 0 || s.x >= this.width || s.z >= this.depth) continue;
      // 同一格子里高度几乎相同的表面只留一个
      const cell = this.byCell[s.z * this.width + s.x]!;
      if (cell.some(i => Math.abs(this.nodes[i]!.y - s.y) < 0.3)) continue;
      view.pointPosition(s.support, this.pos);
      const node: NavNode = {
        ...s, id: this.nodes.length, out: [], outCost: [], into: [],
        ox: this.pos[0]!, oy: this.pos[1]!, oz: this.pos[2]!,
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
        if (o.y > node.y + 0.05 && o.y - 0.3 < node.y + HEADROOM) blocked[node.id] = 1;
      }
      for (const b of level.blockers) {
        const cx = node.x + 0.5, cz = node.z + 0.5;
        if (cx < b.minX - 0.15 || cx > b.maxX + 0.15 || cz < b.minZ - 0.15 || cz > b.maxZ + 0.15) continue;
        if (b.top > node.y + 0.3 && b.bottom < node.y + HEADROOM) blocked[node.id] = 1;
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
            if (dy > CLIMB || dy < -DROP) continue;
            if (dx && dz && !(this.passable(node.x + dx, node.z, node.y, other.y, blocked) && this.passable(node.x, node.z + dz, node.y, other.y, blocked))) continue;
            const flat = dx && dz ? Math.SQRT2 : 1;
            const c = flat + Math.max(0, dy) * 1.2 + Math.max(0, -dy - 1) * 0.6;
            node.out.push(m);
            node.outCost.push(c);
            other.into.push(node.id);
          }
        }
      }
    }
    // 目标：心核周围 1.6 以内的节点
    const h = level.heart;
    for (const node of this.nodes) {
      const d = Math.hypot(node.x + 0.5 - h.x, node.z + 0.5 - h.z);
      if (d < 1.75 && Math.abs(node.y - h.y) < 1.2 && !blocked[node.id]) this.goals.push(node.id);
    }
    if (!this.goals.length) throw new Error(level.spec.id + '：心核周围没有可站立的位置');
  }

  private passable(x: number, z: number, y0: number, y1: number, blocked: Uint8Array): boolean {
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return false;
    return this.byCell[z * this.width + x]!.some(i => !blocked[i] && Math.abs(this.nodes[i]!.y - y0) <= CLIMB && Math.abs(this.nodes[i]!.y - y1) <= CLIMB);
  }

  /** 动态物体（敌人除外）登记为导航障碍 */
  refreshObstacles(v: SimView, live: ReadonlySet<number>, isFoeCore: (point: number) => boolean): void {
    const T = this.defs.tag;
    this.resetObstacles();
    const p = this.pos;
    for (const o of live) {
      const fixed = v.objectFixed(o);
      // 关卡里的固定物体已经在静态导航里处理过；动态的和玩家造的固定物体（荆棘）在这里登记
      if (fixed && o < this.level.objectCount) continue;
      const pts = v.objectPoints(o);
      if (pts.some(isFoeCore)) continue;
      for (const pt of pts) {
        if (v.hasTag(pt, T.Debris) || v.hasTag(pt, T.Enemy)) continue;
        const mat = this.defs.materialName(v.pointMaterial[pt]!);
        if (mat === 'Plank' || mat === 'Beam' || mat === 'Ember' || mat === 'WaterOrb' || mat === 'Bolt' || mat === 'Shell') continue;
        const s = v.pointShape(pt);
        const r = s.kind === 'sphere' ? s.radius : Math.max(s.hx, s.hz);
        const h = s.kind === 'sphere' ? s.radius : s.hy;
        if (r < 0.2) continue;
        v.pointPosition(pt, p);
        const weight = v.attribute(pt, this.defs.attr.Avoidance) ?? 0;
        this.addObstacle(p[0]! - r, p[0]! + r, p[2]! - r, p[2]! + r, p[1]! - h, p[1]! + h, weight);
      }
    }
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

  /** 根据模拟当前状态更新节点有效性与代价，然后重算流场。 */
  update(view: SimView): void {
    const { defs } = this;
    const A = defs.attr, T = defs.tag;
    for (const node of this.nodes) {
      const id = node.id;
      let ok = view.pointAlive[node.support] === 1 || (node.base !== undefined && node.base >= 0 && view.pointAlive[node.base] === 1);
      if (ok && node.dynamic) {
        view.pointPosition(node.support, this.pos);
        const d = Math.abs(this.pos[0]! - node.ox) + Math.abs(this.pos[1]! - node.oy) * 2 + Math.abs(this.pos[2]! - node.oz);
        if (d > 0.4) ok = false;
      }
      if (this.blocked[id]) ok = false;
      this.valid[id] = ok ? 1 : 0;
      if (!ok) continue;
      const p = view.pointAlive[node.support] === 1 ? node.support : node.base!;
      let c = 0;
      if (node.liquid === 'deep' && !view.hasTag(p, T.Frozen)) c += view.attribute(p, A.DeepCost)!;
      if (node.liquid === 'lava' && view.hasTag(p, T.Lava)) c += view.attribute(p, A.LavaCost)!;
      if (node.liquid === 'shallow') c += view.hasTag(p, T.Frozen) ? 0 : view.attribute(p, A.ShallowCost)!;
      if (view.hasTag(p, T.Burning)) c += view.attribute(p, A.BurnCost)!;
      if ((view.attribute(p, A.Charge) ?? 0) > 20) c += view.attribute(p, A.ChargeCost)!;
      const temp = view.attribute(p, A.Temperature) ?? 20;
      if (temp > 200 && node.liquid !== 'lava') c += view.attribute(p, A.HeatCost)!;
      const k = (node.z * this.width + node.x) * 3;
      const w = this.obstacle[k + 2]!;
      if (w > 0) {
        const bottom = this.obstacle[k]!, top = this.obstacle[k + 1]!;
        // 障碍压在这个表面上：矮的绕着走，高过一人的几乎走不通
        if (bottom < node.y + 1.0 && top > node.y + 0.05) c += top - node.y > 1.3 ? view.attribute(p, A.WallCost)! : w;
      }
      this.cost[id] = c;
    }
    this.flow();
    this.version++;
  }

  private flow(): void {
    const n = this.nodes.length;
    const dist = this.dist, next = this.next, heap = this.heap;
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
          if (size >= heap.length) continue;
          push(from);
        }
      }
    }
  }

  /** 敌人所在的节点：所在格子里、位于身体下方最近的表面。 */
  locate(x: number, y: number, z: number, radius: number): number {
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
          if (below < -0.6 || below > 3.5) continue;
          const h = Math.hypot(cx + 0.5 - x, cz + 0.5 - z);
          const score = h * 2 + Math.abs(below) * 0.5 + (dx || dz ? 0.5 : 0);
          if (score < bestScore) { bestScore = score; best = id; }
        }
      }
    }
    return best;
  }

  /** 在有限跳距内找有路通往心核的落脚点，优先靠近目标且危险较少的位置。 */
  landing(x: number, y: number, z: number, attempt: number): NavNode | undefined {
    let best: NavNode | undefined, score = Infinity;
    // 重试时换方向，避免反复撞上同一段墙。
    const angle = attempt * 2.4;
    const sx = Math.cos(angle), sz = Math.sin(angle);
    for (const node of this.nodes) {
      if (!this.valid[node.id] || Math.abs(node.y - y) > CLIMB) continue;
      const range = Math.hypot(node.x + 0.5 - x, node.z + 0.5 - z);
      if (range > 3.5 || range < 0.8) continue;
      const value = this.dist[node.id]! + this.cost[node.id]! + range * 0.25 + (node.x - x) * sx + (node.z - z) * sz;
      if (value < score) { best = node; score = value; }
    }
    return best;
  }

  /** 从某个格子出发的当前路线（用于在地面上绘制路线提示） */
  route(x: number, z: number, y: number, limit = 200): NavNode[] {
    let id = this.locate(x + 0.5, y + 0.5, z + 0.5, 0.3);
    const out: NavNode[] = [];
    const seen = new Set<number>();
    while (id >= 0 && out.length < limit && !seen.has(id)) {
      seen.add(id);
      out.push(this.nodes[id]!);
      id = this.next[id]!;
    }
    return out;
  }
}
