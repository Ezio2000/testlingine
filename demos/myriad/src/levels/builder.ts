// 关卡构建器：地形柱、液面、结构和装饰 → ningine 场景数据 + 导航表面 + 渲染元数据。
// loadScene 按数组顺序生成物体、按顺序给部位点编号，所以构建时就能算出每个点的编号。
import type { ObjectDesc, PointDesc, SceneData, ShapeDesc, Vec3 } from '@ningine/core';
import type { Defs, Overrides } from '../core/defs';
import { Rng, fbm2 } from '../core/rng';
import type {
  BaseMaterial, Blocker, BuiltLevel, CapMaterial, Column, Decor, LevelSpec, LiquidTile, Surface,
} from './types';

export const CAP = 0.12;
const Q_IDENTITY = [0, 0, 0, 1] as const;

export function quatY(angle: number): readonly [number, number, number, number] {
  return [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
}
export function quatAxis(ax: number, ay: number, az: number, angle: number): readonly [number, number, number, number] {
  const l = Math.hypot(ax, ay, az) || 1, s = Math.sin(angle / 2);
  return [ax / l * s, ay / l * s, az / l * s, Math.cos(angle / 2)];
}
export function quatMul(a: readonly number[], b: readonly number[]): readonly [number, number, number, number] {
  const [ax, ay, az, aw] = a as [number, number, number, number];
  const [bx, by, bz, bw] = b as [number, number, number, number];
  const q: [number, number, number, number] = [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
  const l = Math.hypot(...q);
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export interface AddOptions {
  /** 每个点的外观提示；字符串对所有点生效 */
  hint?: string | ((index: number) => string | undefined);
  /** 把这些点的顶面登记为可站立表面 */
  surfaces?: boolean | ((index: number) => boolean);
  /** 登记为静态障碍（固定物体） */
  block?: boolean;
}

export class LevelBuilder {
  readonly rng: Rng;
  readonly cols: (Column | null)[];
  readonly liquids: LiquidTile[] = [];
  readonly surfaces: Surface[] = [];
  readonly blockers: Blocker[] = [];
  readonly hints = new Map<number, string>();
  readonly decor: Decor[] = [];
  readonly objects: ObjectDesc[] = [];
  readonly rifts: BuiltLevel['rifts'] = [];
  heartAt?: BuiltLevel['heart'];
  killY = -6;
  private points = 0;
  private bounds = { minY: 0, maxY: 2 };

  constructor(readonly defs: Defs, readonly spec: LevelSpec, readonly width: number, readonly depth: number) {
    this.rng = new Rng(spec.seed);
    this.cols = new Array(width * depth).fill(null);
  }

  get climate(): Overrides['climate'] { return this.spec.climate; }

  inside(x: number, z: number): boolean { return x >= 0 && z >= 0 && x < this.width && z < this.depth; }
  column(x: number, z: number): Column | null { return this.inside(x, z) ? this.cols[z * this.width + x]! : null; }
  /** 格子中心的世界坐标：格子 (x, z) 的中心在 (x + 0.5, z + 0.5) */
  cx(x: number): number { return x + 0.5; }

  height(x: number, z: number): number {
    const c = this.column(x, z);
    if (c) return c.top;
    const l = this.liquids.find(t => t.x === x && t.z === z);
    return l ? l.level : -Infinity;
  }

  noise(x: number, z: number, scale = 0.15, octaves = 4, seed = 0): number {
    return fbm2(x * scale, z * scale, this.spec.seed * 7 + seed, octaves);
  }

  /** 一根地形柱。top 是地表高度，bottom 是柱底。 */
  col(x: number, z: number, top: number, cap: CapMaterial, base: BaseMaterial = 'Bedrock', opts: { bottom?: number; style?: string } = {}): void {
    if (!this.inside(x, z)) return;
    this.cols[z * this.width + x] = {
      x, z, top, cap, base, bottom: opts.bottom ?? -1.5, style: opts.style, capPoint: -1, basePoint: -1,
    };
  }

  clear(x: number, z: number): void {
    if (this.inside(x, z)) this.cols[z * this.width + x] = null;
  }

  /** 液面：浅水可涉水，深水溺毙，熔岩灼烧，薄冰会融化 */
  liquid(x: number, z: number, kind: LiquidTile['kind'], level: number, bed = level - 1.2): void {
    if (!this.inside(x, z)) return;
    this.clear(x, z);
    const old = this.liquids.findIndex(t => t.x === x && t.z === z);
    if (old >= 0) this.liquids.splice(old, 1);
    this.liquids.push({ x, z, kind, level, bed, point: -1 });
  }

  /** 加入一个物体，返回它的物体编号和首个点编号。 */
  add(desc: ObjectDesc, opts: AddOptions = {}): { object: number; first: number } {
    const object = this.objects.length;
    const first = this.points;
    this.objects.push(desc);
    desc.points.forEach((p, i) => {
      const id = first + i;
      const hint = typeof opts.hint === 'function' ? opts.hint(i) : opts.hint;
      if (hint) this.hints.set(id, hint);
      const surf = typeof opts.surfaces === 'function' ? opts.surfaces(i) : opts.surfaces;
      const [wx, wy, wz] = worldOf(desc, p);
      const half = halfExtents(p.shape, p.rotation);
      this.bounds.maxY = Math.max(this.bounds.maxY, wy + half[1]);
      if (surf) {
        // 一块板可能横跨多个格子：每个被覆盖的格子都登记一个表面
        for (let gx = Math.floor(wx - half[0] + 0.3); gx <= Math.floor(wx + half[0] - 0.3); gx++) {
          for (let gz = Math.floor(wz - half[2] + 0.3); gz <= Math.floor(wz + half[2] - 0.3); gz++) {
            this.surfaces.push({ x: gx, z: gz, y: wy + half[1], support: id, dynamic: !desc.fixed });
          }
        }
      }
      if (opts.block) {
        this.blockers.push({ minX: wx - half[0], maxX: wx + half[0], minZ: wz - half[2], maxZ: wz + half[2], top: wy + half[1], bottom: wy - half[1] });
      }
    });
    this.points += desc.points.length;
    return { object, first };
  }

  point(material: string, shape: ShapeDesc, position: Vec3, over: Overrides = {}, rotation?: readonly [number, number, number, number]): PointDesc {
    return this.defs.point(material, shape, position, { climate: this.climate, ...over }, rotation);
  }

  prefab(name: string, x: number, y: number, z: number, opts: AddOptions & { rot?: number; over?: Overrides; rotation?: readonly [number, number, number, number] } = {}) {
    const desc = this.defs.prefab(name, [x, y, z], { climate: this.climate, ...opts.over });
    const rotation = opts.rotation ?? (opts.rot ? quatY(opts.rot) : undefined);
    return this.add(rotation ? { ...desc, rotation } : desc, opts);
  }

  box(material: string, x: number, y: number, z: number, hx: number, hy: number, hz: number,
    opts: AddOptions & { fixed?: boolean; rot?: number; over?: Overrides; rotation?: readonly [number, number, number, number] } = {}) {
    const rotation = opts.rotation ?? (opts.rot ? quatY(opts.rot) : undefined);
    const desc: ObjectDesc = {
      position: [x, y, z], fixed: opts.fixed ?? true,
      ...(rotation ? { rotation } : {}),
      points: [this.point(material, { kind: 'box', hx, hy, hz }, [0, 0, 0], opts.over)],
    };
    return this.add(desc, opts);
  }

  // ---------------------------------------------------------------- 结构

  tree(x: number, z: number, kind: 'Tree' | 'Pine' = 'Tree', scale = 1): void {
    const c = this.column(x, z);
    if (!c) return;
    const rot = this.rng.range(0, Math.PI * 2);
    this.prefab(kind, this.cx(x) + this.rng.range(-0.15, 0.15), c.top, this.cx(z) + this.rng.range(-0.15, 0.15), {
      rot, hint: kind === 'Pine' ? 'pine' : 'tree',
      over: { attrs: { Fuel: 11 * scale } },
    });
  }

  /** 木桥：一串木板连成一个动态物体，两端搭在岸上。沿 x 或 z 方向。两端没有地面时补一块桥台。 */
  bridge(x0: number, z0: number, x1: number, z1: number, y: number, opts: { material?: string; rails?: boolean; width?: number } = {}): void {
    for (const [x, z] of [[x0, z0], [x1, z1]] as const) {
      if (!this.column(x, z) && !this.liquids.some(l => l.x === x && l.z === z)) this.col(x, z, y - 0.16, 'Cobble', 'Bedrock', { bottom: y - 1.4 });
    }
    const alongX = z0 === z1;
    const n = alongX ? Math.abs(x1 - x0) + 1 : Math.abs(z1 - z0) + 1;
    const dir = alongX ? Math.sign(x1 - x0) || 1 : Math.sign(z1 - z0) || 1;
    const w = opts.width ?? 0.48;
    const material = opts.material ?? 'Plank';
    const points: PointDesc[] = [];
    for (let i = 0; i < n; i++) {
      const lx = alongX ? i * dir : 0;
      const lz = alongX ? 0 : i * dir;
      const shape: ShapeDesc = alongX ? { kind: 'box', hx: 0.49, hy: 0.08, hz: w } : { kind: 'box', hx: w, hy: 0.08, hz: 0.49 };
      points.push(this.point(material, shape, [lx, 0, lz]));
    }
    const connections: [number, number][] = [];
    for (let i = 0; i + 1 < n; i++) connections.push([i, i + 1]);
    this.add({ position: [this.cx(x0), y - 0.08, this.cx(z0)], points, connections }, { hint: 'plank', surfaces: true });
  }

  /** 平台：一块覆盖矩形区域的板（多层关卡的楼面）。固定或动态。 */
  slab(x0: number, z0: number, x1: number, z1: number, y: number, material: string, opts: { fixed?: boolean; thick?: number; hint?: string } = {}) {
    const t = opts.thick ?? 0.15;
    const points: PointDesc[] = [];
    const connections: [number, number][] = [];
    const nx = x1 - x0 + 1, nz = z1 - z0 + 1;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        points.push(this.point(material, { kind: 'box', hx: 0.5, hy: t, hz: 0.5 }, [i, 0, j]));
        const k = j * nx + i;
        if (i > 0) connections.push([k - 1, k]);
        if (j > 0) connections.push([k - nx, k]);
      }
    }
    return this.add({ position: [this.cx(x0), y - t, this.cx(z0)], fixed: opts.fixed ?? true, points, connections },
      { hint: opts.hint ?? 'slab', surfaces: true });
  }

  /** 竖直的柱子（固定），用于托住楼面、桥墩等 */
  pillar(x: number, z: number, y0: number, y1: number, material = 'Stone', r = 0.28, hint = 'pillar') {
    const h = (y1 - y0) / 2;
    return this.box(material, x, y0 + h, z, r, h, r, { hint, block: true });
  }

  /**
   * 由 1×1×1 立方体连成的一整块（台地、碎石堆、石拱）。相邻的立方体互相连接；
   * 动态的岩体被炸掉几块之后会断成几截，各自翻滚坠落。cells 是格子坐标（立方体的最小角）。
   */
  mass(cells: readonly (readonly [number, number, number])[], material: string, opts: { fixed?: boolean; hint?: string; size?: number } = {}) {
    if (!cells.length) return null;
    const size = opts.size ?? 1;
    const [ox, oy, oz] = cells[0]!;
    const index = new Map<string, number>();
    const points: PointDesc[] = cells.map(([x, y, z], i) => {
      index.set(`${x},${y},${z}`, i);
      return this.point(material, { kind: 'box', hx: size / 2 - 0.005, hy: size / 2 - 0.005, hz: size / 2 - 0.005 },
        [(x - ox) * size, (y - oy) * size, (z - oz) * size]);
    });
    const connections: [number, number][] = [];
    cells.forEach(([x, y, z], i) => {
      for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const) {
        const j = index.get(`${x + dx},${y + dy},${z + dz}`);
        if (j !== undefined) connections.push([i, j]);
      }
    });
    return this.add({ position: [ox * size + size / 2, oy * size + size / 2, oz * size + size / 2], fixed: opts.fixed ?? false, points, connections },
      { hint: opts.hint ?? 'block' });
  }

  /** 石拱：两根柱子和一条横梁连成一个动态物体，横跨在 (x0,z0)-(x1,z1) 之间（沿 x 或 z）。 */
  arch(x0: number, z0: number, x1: number, z1: number, base: number, height: number, material = 'Sandrock'): void {
    const cells: [number, number, number][] = [];
    const alongX = z0 === z1;
    const n = alongX ? x1 - x0 : z1 - z0;
    const y0 = Math.round(base);
    for (let i = 0; i <= n; i++) {
      const x = alongX ? x0 + i : x0, z = alongX ? z0 : z0 + i;
      const pillar = i === 0 || i === n;
      for (let y = pillar ? y0 : y0 + height - 1; y < y0 + height; y++) cells.push([x, y, z]);
    }
    // 先放柱脚，保证第一个点在地上
    this.mass(cells, material, { hint: 'block' });
  }

  /** 浮空平台：一块动态石板压在一两块浮空石上。浮空石碎了，平台连同上面的东西一起坠落。 */
  floater(x0: number, z0: number, x1: number, z1: number, top: number, cap = 'Cobble'): void {
    // 平台四周至少要挨着一块地面：缺的补成悬空石阶
    void cap;
    const t = 0.25;
    const { first } = this.slab(x0, z0, x1, z1, top, cap === 'Grass' ? 'Stone' : 'Stone', { fixed: false, thick: t, hint: 'floater' });
    void first;
    const cx = (x0 + x1 + 1) / 2, cz = (z0 + z1 + 1) / 2;
    const stones = (x1 - x0 + 1) * (z1 - z0 + 1) > 4 ? [[cx - 0.6, cz - 0.6], [cx + 0.6, cz + 0.6]] : [[cx, cz]];
    for (const [sx, sz] of stones) this.prefab('Levitator', sx!, top - 2 * t - 0.5, sz!, { hint: 'levistone' });
  }

  /** 木楼板：动态木板搭在四根木柱上。柱子烧掉，楼板塌下来。 */
  mezzanine(x0: number, z0: number, x1: number, z1: number, ground: number, top: number): void {
    const t = 0.12;
    for (const [px, pz] of [[x0 + 0.2, z0 + 0.2], [x1 + 0.8, z0 + 0.2], [x0 + 0.2, z1 + 0.8], [x1 + 0.8, z1 + 0.8]] as const) {
      const h = (top - 2 * t - ground) / 2;
      this.box('Beam', px, ground + h, pz, 0.13, h, 0.13, { hint: 'post' });
    }
    this.slab(x0, z0, x1, z1, top, 'Plank', { fixed: false, thick: t, hint: 'plank' });
  }

  /** 宝塔：每层四根柱子、一层楼板、一圈屋檐，全部连成一个动态物体，烧掉底层的柱子就会整体塌落。 */
  pagoda(x: number, z: number, tiers: number): void {
    const c = this.column(x, z);
    const ground = c ? c.top : 0;
    const points: PointDesc[] = [];
    const conn: [number, number][] = [];
    let below: number[] = [];
    let y = 0;
    for (let k = 0; k < tiers; k++) {
      const w = 1.25 - k * 0.22, h = 0.85;
      const posts: number[] = [];
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        posts.push(points.length);
        points.push(this.point('Beam', { kind: 'box', hx: 0.09, hy: h / 2, hz: 0.09 }, [sx * (w - 0.2), y + h / 2, sz * (w - 0.2)]));
      }
      const floor = points.length;
      points.push(this.point('Plank', { kind: 'box', hx: w, hy: 0.08, hz: w }, [0, y + h + 0.08, 0]));
      const roof = points.length;
      points.push(this.point('Roof', { kind: 'box', hx: w + 0.32, hy: 0.1, hz: w + 0.32 }, [0, y + h + 0.26, 0]));
      for (const p of posts) conn.push([p, floor]);
      conn.push([floor, roof]);
      if (below.length) for (const p of posts) conn.push([p, below[0]!]);
      below = [roof];
      y += h + 0.36;
    }
    const spire = points.length;
    points.push(this.point('Roof', { kind: 'box', hx: 0.08, hy: 0.4, hz: 0.08 }, [0, y + 0.3, 0]));
    conn.push([spire, below[0]!]);
    this.add({ position: [this.cx(x), ground, this.cx(z)], points, connections: conn }, {
      hint: i => this.defs.matName[points[i]!.material] === 'Roof' ? 'roof' : this.defs.matName[points[i]!.material] === 'Beam' ? 'post' : 'plank',
    });
  }

  /** 浮岛：半径内的地形柱，底部向中心收尖（从下往上看是倒锥） */
  island(cx: number, cz: number, radius: number, top: number, cap: CapMaterial, base: BaseMaterial = 'Bedrock', wobble = 0.35): void {
    for (let z = Math.floor(cz - radius - 1); z <= Math.ceil(cz + radius + 1); z++) {
      for (let x = Math.floor(cx - radius - 1); x <= Math.ceil(cx + radius + 1); x++) {
        const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
        const edge = radius + (this.noise(x, z, 0.4, 2, 7) - 0.5) * wobble * 2;
        if (d > edge) continue;
        const depth = 1.2 + (edge - d) * 1.25 + this.noise(x, z, 0.5, 2, 3) * 1.2;
        const h = top + Math.round((this.noise(x, z, 0.3, 2, 11) - 0.5) * 2) * 0.25 * (d < edge - 1 ? 1 : 0);
        this.col(x, z, h, cap, base, { bottom: top - depth });
      }
    }
  }

  heart(x: number, z: number): void {
    const c = this.column(x, z);
    const y = c ? c.top : 0;
    const { first } = this.prefab('Heart', this.cx(x), y, this.cx(z), { hint: 'heart', block: true });
    // 预制体的部位按名称排序，按材料找出心核与基座
    const pts = this.defs.project.prefabs.Heart!.points;
    const heart = pts.findIndex(p => this.defs.matName[p.material] === 'HeartStone');
    const pedestal = pts.findIndex(p => this.defs.matName[p.material] === 'Pedestal');
    this.heartAt = { x: this.cx(x), y, z: this.cx(z), point: first + heart, pedestal: first + pedestal };
  }

  rift(x: number, z: number, air = false, altitude = 4): void {
    const c = this.column(x, z);
    const y = (c ? c.top : this.height(x, z) === -Infinity ? 0 : this.height(x, z)) + (air ? altitude : 0.6);
    this.rifts.push({ x: this.cx(x), y, z: this.cx(z), air });
  }

  deco(kind: string, x: number, y: number, z: number, scale = 1, rot = 0, color?: number): void {
    this.decor.push({ kind, x, y, z, scale, rot, color });
  }

  // ---------------------------------------------------------------- 输出

  finish(): BuiltLevel {
    // 地形柱和液面排在最前面：编号稳定、按行优先
    const terrain: ObjectDesc[] = [];
    const meta: { col?: Column; liquid?: LiquidTile }[] = [];
    const climate = this.climate;
    for (const c of this.cols) {
      if (!c) continue;
      const pts: PointDesc[] = [];
      const capT = c.cap ? CAP : 0;
      const baseH = c.top - capT - c.bottom;
      if (baseH > 0.001) {
        pts.push(this.defs.point(c.base, { kind: 'box', hx: 0.5, hy: baseH / 2, hz: 0.5 }, [0, c.bottom + baseH / 2, 0], { climate }));
      }
      if (c.cap) {
        // 同一种草的燃点和燃料随位置起伏，火线因此参差不齐
        const n = this.noise(c.x, c.z, 0.35, 2, 91);
        const attrs: Overrides['attrs'] = {};
        const ign = this.defs.materialValue(this.defs.material(c.cap), 'Ignition');
        const fuel = this.defs.materialValue(this.defs.material(c.cap), 'Fuel');
        if (ign !== null) attrs.Ignition = ign * (0.85 + n * 0.3);
        if (fuel !== null) attrs.Fuel = fuel * (0.75 + this.rng.next() * 0.5);
        pts.push(this.defs.point(c.cap, { kind: 'box', hx: 0.5, hy: CAP / 2, hz: 0.5 }, [0, c.top - CAP / 2, 0], { climate, attrs }));
      }
      terrain.push({
        position: [this.cx(c.x), 0, this.cx(c.z)], fixed: true, points: pts,
        connections: pts.length === 2 ? [[0, 1]] : [],
      });
      meta.push({ col: c });
    }
    for (const l of this.liquids) {
      const material = l.kind === 'shallow' ? 'Shallows' : l.kind === 'deep' ? 'DeepWater' : l.kind === 'lava' ? 'Lava' : 'ThinIce';
      // 浅水的碰撞面在水面下 0.3（涉水），其余在液面处
      const top = l.kind === 'shallow' ? l.level - 0.3 : l.kind === 'ice' ? l.level : l.level - 0.04;
      const t = l.kind === 'ice' ? 0.09 : 0.06;
      terrain.push({
        position: [this.cx(l.x), 0, this.cx(l.z)], fixed: true,
        points: [this.defs.point(material, { kind: 'box', hx: 0.5, hy: t, hz: 0.5 }, [0, top - t, 0], { climate })],
      });
      meta.push({ liquid: l });
    }
    // 重新编号：地形在前，其余物体在后。此前登记的表面都属于结构物体，稍后整体后移。
    const objects = [...terrain, ...this.objects];
    const structureSurfaces = this.surfaces.splice(0);
    let id = 0;
    for (let i = 0; i < terrain.length; i++) {
      const m = meta[i]!;
      const n = terrain[i]!.points.length;
      if (m.col) {
        const c = m.col;
        c.basePoint = n === 2 || !c.cap ? id : -1;
        c.capPoint = c.cap ? id + n - 1 : -1;
        this.surfaces.push({ x: c.x, z: c.z, y: c.top, support: c.cap ? c.capPoint : c.basePoint, base: c.basePoint, dynamic: false });
        this.bounds.minY = Math.min(this.bounds.minY, c.bottom);
        this.bounds.maxY = Math.max(this.bounds.maxY, c.top);
      } else if (m.liquid) {
        const l = m.liquid;
        l.point = id;
        const y = l.kind === 'shallow' ? l.level - 0.3 : l.kind === 'ice' ? l.level : l.level - 0.04;
        this.surfaces.push({ x: l.x, z: l.z, y, support: id, dynamic: false, liquid: l.kind });
        this.bounds.minY = Math.min(this.bounds.minY, l.bed);
      }
      id += n;
    }
    const shift = id;
    // 构建过程中登记的其他物体的编号整体后移
    const hints = new Map<number, string>();
    for (const [p, h] of this.hints) hints.set(p + shift, h);
    for (const s of structureSurfaces) s.support += shift;
    this.surfaces.push(...structureSurfaces);
    if (this.heartAt) { this.heartAt.point += shift; this.heartAt.pedestal += shift; }
    if (!this.heartAt) throw new Error(this.spec.id + ' 没有心核');
    if (!this.rifts.length) throw new Error(this.spec.id + ' 没有裂隙');
    const scene: SceneData = {
      name: this.spec.id,
      bounds: { min: [0, this.bounds.minY, 0], max: [this.width, this.bounds.maxY, this.depth] },
      objects,
    };
    return {
      spec: this.spec, scene, width: this.width, depth: this.depth,
      columns: this.cols, liquids: this.liquids, surfaces: this.surfaces, blockers: this.blockers,
      hints, heart: this.heartAt, rifts: this.rifts, killY: Math.min(this.killY, this.bounds.minY - 4),
      objectCount: objects.length, pointCount: this.points + shift, decor: this.decor,
    };
  }

}

function worldOf(desc: ObjectDesc, p: PointDesc): [number, number, number] {
  const r = desc.rotation ?? Q_IDENTITY;
  const [vx, vy, vz] = p.position;
  const [qx, qy, qz, qw] = r;
  const cx = qy * vz - qz * vy, cy = qz * vx - qx * vz, cz = qx * vy - qy * vx;
  return [
    desc.position[0] + vx + 2 * (qw * cx + qy * cz - qz * cy),
    desc.position[1] + vy + 2 * (qw * cy + qz * cx - qx * cz),
    desc.position[2] + vz + 2 * (qw * cz + qx * cy - qy * cx),
  ];
}

function halfExtents(shape: ShapeDesc, rotation?: readonly number[]): [number, number, number] {
  if (shape.kind === 'sphere') return [shape.radius, shape.radius, shape.radius];
  if (!rotation) return [shape.hx, shape.hy, shape.hz];
  // 旋转后的轴对齐包围盒
  const [x, y, z, w] = rotation as [number, number, number, number];
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
  const h = [shape.hx, shape.hy, shape.hz];
  return [0, 1, 2].map(r => Math.abs(m[r * 3]!) * h[0]! + Math.abs(m[r * 3 + 1]!) * h[1]! + Math.abs(m[r * 3 + 2]!) * h[2]!) as [number, number, number];
}
