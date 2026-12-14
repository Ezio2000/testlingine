// 关卡构建器：地形柱、液面、结构和装饰 → ningine 场景数据 + 导航表面 + 渲染元数据。
// 先构造地形，再向 SceneBuilder 追加结构，按返回的编号登记元数据。
import type { ObjectDesc, PointDesc, Vec3 } from '@ningine/core';
import type { Defs, Overrides } from '../core/defs';
import { Rng, fbm2, blockGrid, panel, eachPartBounds, quatY, SceneBuilder } from '@ningine/game';
import type {
  BaseMaterial, Blocker, BuiltLevel, CapMaterial, Column, Decor, LevelSpec, LiquidTile, Surface,
} from './types';

import layouts from '../content/layouts.json';
type Cell = [x: number, z: number];
type Span = [x0: number, z0: number, x1: number, z1: number];
type Site = { prefab: string; locations: [...Cell, number?][]; ground?: Cell } | { trees: Cell[] }
  | { arch: [...Cell, number, number] } | { pagoda: [...Cell, number] } | { bridge: [...Span, number] }
  | { slab: [...Span, number, string, number] } | { pillars: [...Cell, number, number, number][] }
  | { platform: [...Span, number, number] } | { floater: [...Span, number] };
export interface Layout {
  heart: Cell;
  rifts: [...Cell, number?][];
  structures?: Site[];
  props?: Site[];
  killY?: number;
  sky?: [number, number, number, number, number, number][];
}

const CAP = 0.12;

interface AddOptions {
  hint?: 'pine' | 'lantern';
  surfaces?: boolean;
  block?: boolean;
}

export class LevelBuilder {
  readonly rng: Rng;
  readonly cols: (Column | null)[];
  private readonly liquidGrid = new Map<number, LiquidTile>();
  readonly surfaces: Surface[] = [];
  readonly blockers: Blocker[] = [];
  readonly hints = new Map<number, string>();
  readonly decor: Decor[] = [];
  private readonly structures: { desc: ObjectDesc; opts: AddOptions }[] = [];
  readonly rifts: BuiltLevel['rifts'] = [];
  private heartDesc?: ObjectDesc;
  private readonly layout: Layout;
  private bounds = { minY: 0, maxY: 2 };

  constructor(readonly defs: Defs, readonly spec: LevelSpec, readonly width: number, readonly depth: number) {
    this.layout = layouts[spec.id] as unknown as Layout;
    this.rng = new Rng(spec.seed);
    this.cols = new Array(width * depth).fill(null);
  }

  get climate(): Overrides['climate'] { return this.spec.climate; }

  inside(x: number, z: number): boolean { return x >= 0 && z >= 0 && x < this.width && z < this.depth; }
  column(x: number, z: number): Column | null { return this.inside(x, z) ? this.cols[z * this.width + x]! : null; }
  /** 格子中心的世界坐标：格子 (x, z) 的中心在 (x + 0.5, z + 0.5) */
  cx(x: number): number { return x + 0.5; }

  height(x: number, z: number): number {
    return this.column(x, z)?.top ?? this.liquidGrid.get(z * this.width + x)?.level ?? -Infinity;
  }

  noise(x: number, z: number, scale = 0.15, octaves = 4, seed = 0): number {
    return fbm2(x * scale, z * scale, this.spec.seed * 7 + seed, octaves);
  }

  /** 一根地形柱。top 是地表高度，bottom 是柱底。 */
  col(x: number, z: number, top: number, cap: CapMaterial, base: BaseMaterial = 'Bedrock', opts: { bottom?: number } = {}): void {
    if (!this.inside(x, z)) return;
    this.cols[z * this.width + x] = {
      x, z, top, cap, base, bottom: opts.bottom ?? -1.5, capPoint: -1, basePoint: -1,
    };
  }

  /** 液面：浅水可涉水，深水溺毙，熔岩灼烧，薄冰会融化 */
  liquid(x: number, z: number, kind: LiquidTile['kind'], level: number, bed = level - 1.2): void {
    if (!this.inside(x, z)) return;
    const key = z * this.width + x;
    this.cols[key] = null;
    this.liquidGrid.delete(key); // 重写液面时仍按最后一次声明的顺序分配点。
    this.liquidGrid.set(key, { x, z, kind, level, bed, point: -1 });
  }

  add(desc: ObjectDesc, opts: AddOptions = {}): ObjectDesc {
    this.structures.push({ desc, opts });
    return desc;
  }

  private register(desc: ObjectDesc, opts: AddOptions, first: number): void {
    eachPartBounds(desc, (index, bounds) => {
      const support = first + index;
      if (opts.hint) this.hints.set(support, opts.hint);
      this.bounds.maxY = Math.max(this.bounds.maxY, bounds.top);
      if (opts.block) this.blockers.push(bounds);
      if (!opts.surfaces) return;
      const { minX, minZ, maxX, maxZ, top } = bounds;
      for (let x = Math.floor(minX + 0.3); x <= Math.floor(maxX - 0.3); x++) {
        for (let z = Math.floor(minZ + 0.3); z <= Math.floor(maxZ - 0.3); z++) {
          this.surfaces.push({ x, z, y: top, support, dynamic: !desc.fixed });
        }
      }
    });
  }

  private part(material: string) {
    return (shape: PointDesc['shape'], local: Vec3) => this.defs.point(material, shape, local, { climate: this.climate });
  }

  prefab(name: string, x: number, y: number, z: number, rot = 0, over?: Overrides) {
    const desc = this.defs.prefab(name, [x, y, z], { climate: this.climate, ...over });
    const hint = name === 'Pine' ? 'pine' : name === 'Lantern' ? 'lantern' : undefined;
    return this.add(rot ? { ...desc, rotation: quatY(rot) } : desc, { hint, block: name === 'Heart' });
  }

  box(material: string, x: number, y: number, z: number, hx: number, hy: number, hz: number, block = false) {
    const point = this.part(material)({ kind: 'box', hx, hy, hz }, [0, 0, 0]);
    this.add({ position: [x, y, z], fixed: true, points: [point] }, { block });
  }

  // ---------------------------------------------------------------- 结构

  private readonly trees: { x: number; z: number; radius: number }[] = [];

  tree(x: number, z: number, kind: 'Tree' | 'Pine' = 'Tree', scale = 1): void {
    const c = this.column(x, z);
    if (!c) return;
    const rot = this.rng.range(0, Math.PI * 2);
    const px = this.cx(x) + this.rng.range(-0.15, 0.15), pz = this.cx(z) + this.rng.range(-0.15, 0.15);
    // 保留随机序列，按树冠和旋转后的根部外接圆排除重复或相交的树。
    const radius = Math.max(...this.defs.points(kind).map(({ shape }) =>
      shape.kind === 'sphere' ? shape.radius : Math.hypot(shape.hx, shape.hz)));
    if (this.trees.some(t => Math.hypot(px - t.x, pz - t.z) < radius + t.radius)) return;
    this.trees.push({ x: px, z: pz, radius });
    this.prefab(kind, px, c.top, pz, rot, { attrs: { Fuel: 11 * scale } });
  }

  /** 木桥：一串木板连成一个动态物体，两端搭在岸上。沿 x 或 z 方向。两端没有地面时补一块桥台。 */
  bridge(x0: number, z0: number, x1: number, z1: number, y: number, material = 'Plank'): void {
    for (const [x, z] of [[x0, z0], [x1, z1]] as const) {
      if (this.height(x, z) === -Infinity) this.col(x, z, y - 0.16, 'Cobble', 'Bedrock', { bottom: y - 1.4 });
    }
    const [hx, hz] = z0 === z1 ? [0.49, 0.48] : [0.48, 0.49];
    this.slab(x0, z0, x1, z1, y, material, 0.08, null, hx, hz);
  }

  /** 桥面与平台共享格子拓扑。桥板沿纵横方向采用不同的留缝。 */
  slab(x0: number, z0: number, x1: number, z1: number, y: number, material: string,
    t = 0.15, fixed: boolean | null = true, hx = 0.5, hz = 0.5) {
    const board = panel(x1 - x0 + 1, z1 - z0 + 1, [hx, t, hz], this.part(material));
    this.add({ position: [this.cx(x0), y - t, this.cx(z0)], ...(fixed === null ? {} : { fixed }), ...board }, { surfaces: true });
  }

  /** 石拱的立柱和横梁是同一个可破坏刚体。 */
  arch(x: number, z: number, span: number, height: number): void {
    const cells: Vec3[] = [];
    for (let i = 0; i < span; i++) {
      for (let j = i === 0 || i === span - 1 ? 0 : height - 1; j < height; j++) cells.push([0, j, i]);
    }
    const body = blockGrid(cells, [0.495, 0.495, 0.495], this.part('Sandrock'));
    this.add({ position: [x + 0.5, 0.5, z + 0.5], fixed: false, ...body });
  }

  /** 浮空平台：一块动态石板压在一两块浮空石上。浮空石碎了，平台连同上面的东西一起坠落。 */
  floater(x0: number, z0: number, x1: number, z1: number, top: number): void {
    const t = 0.25;
    this.slab(x0, z0, x1, z1, top, 'Stone', t, false);
    const cx = (x0 + x1 + 1) / 2, cz = (z0 + z1 + 1) / 2;
    const stones: [number, number][] = (x1 - x0 + 1) * (z1 - z0 + 1) > 4 ? [[cx - 0.6, cz - 0.6], [cx + 0.6, cz + 0.6]] : [[cx, cz]];
    for (const [sx, sz] of stones) this.prefab('Levitator', sx, top - 2 * t - 0.5, sz);
  }

  /** 木楼板：动态木板搭在四根木柱上。柱子烧掉，楼板塌下来。 */
  mezzanine(x0: number, z0: number, x1: number, z1: number, ground: number, top: number): void {
    const t = 0.12;
    for (const [px, pz] of [[x0 + 0.2, z0 + 0.2], [x1 + 0.8, z0 + 0.2], [x0 + 0.2, z1 + 0.8], [x1 + 0.8, z1 + 0.8]] as const) {
      const h = (top - 2 * t - ground) / 2;
      this.box('Beam', px, ground + h, pz, 0.13, h, 0.13);
    }
    this.slab(x0, z0, x1, z1, top, 'Plank', t, false);
  }

  /** 宝塔：每层四根柱子、一层楼板、一圈屋檐，全部连成一个动态物体，烧掉底层的柱子就会整体塌落。 */
  pagoda(x: number, z: number, tiers: number): void {
    const ground = this.column(x, z)?.top ?? 0;
    const points: PointDesc[] = [];
    const conn: [number, number][] = [];
    let below: number | undefined;
    let y = 0;
    for (let k = 0; k < tiers; k++) {
      const w = 1.25 - k * 0.22, h = 0.85;
      const posts: number[] = [];
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        posts.push(points.length);
        points.push(this.part('Beam')({ kind: 'box', hx: 0.09, hy: h / 2, hz: 0.09 }, [sx * (w - 0.2), y + h / 2, sz * (w - 0.2)]));
      }
      const floor = points.length;
      points.push(this.part('Plank')({ kind: 'box', hx: w, hy: 0.08, hz: w }, [0, y + h + 0.08, 0]));
      const roof = points.length;
      points.push(this.part('Roof')({ kind: 'box', hx: w + 0.32, hy: 0.1, hz: w + 0.32 }, [0, y + h + 0.26, 0]));
      for (const p of posts) conn.push([p, floor]);
      conn.push([floor, roof]);
      if (below !== undefined) for (const p of posts) conn.push([p, below]);
      below = roof;
      y += h + 0.36;
    }
    const spire = points.length;
    points.push(this.part('Roof')({ kind: 'box', hx: 0.08, hy: 0.4, hz: 0.08 }, [0, y + 0.3, 0]));
    conn.push([spire, below!]);
    this.add({ position: [this.cx(x), ground, this.cx(z)], points, connections: conn });
  }

  /** 结构先于程序化植被生成。静态物件在地形完成后，按声明顺序装配。 */
  landmarks(sites = this.layout.structures ?? []): void {
    for (const site of sites) {
      if ('trees' in site) for (const pos of site.trees) this.tree(...pos);
      else if ('arch' in site) this.arch(...site.arch);
      else if ('bridge' in site) this.bridge(...site.bridge);
      else if ('pagoda' in site) this.pagoda(...site.pagoda);
      else if ('slab' in site) this.slab(...site.slab);
      else if ('floater' in site) this.floater(...site.floater);
      else if ('platform' in site) this.mezzanine(...site.platform);
      else if ('pillars' in site) for (const [x,z,lo,hi,r] of site.pillars) this.box('Stone', x, lo + (hi - lo) / 2, z, r, (hi - lo) / 2, r, true);
      else for (const [x, z, y] of site.locations) {
        const top = y ?? this.column(...(site.ground ?? [Math.floor(x), Math.floor(z)] as Cell))?.top;
        if (top !== undefined) this.prefab(site.prefab, x, top, z);
      }
    }
  }

  private populate(): void {
    const { heart: [x, z], rifts, props, sky } = this.layout;
    if (props) this.landmarks(props);
    if (sky) sky.forEach(([count, pad, lo, hi, min, max], i) => {
      for (let j = 0; j < count; j++) this.deco(i ? 'rock' : 'cloud', this.rng.range(-pad, this.width + pad),
        this.rng.range(lo, hi), this.rng.range(-pad, this.depth + pad), this.rng.range(min, max));
    });
    this.heartDesc = this.prefab('Heart', this.cx(x), this.column(x, z)?.top ?? 0, this.cx(z));
    for (const [rx, rz, altitude] of rifts) {
      const ground = this.height(rx, rz);
      const y = (ground === -Infinity ? 0 : ground) + (altitude ?? 0.6);
      this.rifts.push({ x: this.cx(rx), y, z: this.cx(rz), air: altitude !== undefined });
    }
  }

  deco(kind: string, x: number, y: number, z: number, scale = 1, rot = 0, color?: number): void {
    this.decor.push({ kind, x, y, z, scale, rot, color });
  }

  // ---------------------------------------------------------------- 输出

  finish(): BuiltLevel {
    this.populate();
    // 地形柱和液面排在最前面：编号稳定、按行优先
    const builder = new SceneBuilder(this.defs);
    const climate = this.climate;
    for (const c of this.cols) {
      if (!c) continue;
      const pts: PointDesc[] = [];
      const baseH = c.top - (c.cap ? CAP : 0) - c.bottom;
      if (baseH > 0.001) {
        pts.push(this.defs.point(c.base, { kind: 'box', hx: 0.5, hy: baseH / 2, hz: 0.5 }, [0, c.bottom + baseH / 2, 0], { climate }));
      }
      if (c.cap) {
        // 同一种草的燃点和燃料随位置起伏，火线因此参差不齐
        const n = this.noise(c.x, c.z, 0.35, 2, 91);
        const attrs: Overrides['attrs'] = {};
        const ign = this.defs.materialValue(c.cap, 'Ignition');
        const fuel = this.defs.materialValue(c.cap, 'Fuel');
        if (ign !== null) attrs.Ignition = ign * (0.85 + n * 0.3);
        if (fuel !== null) attrs.Fuel = fuel * (0.75 + this.rng.next() * 0.5);
        pts.push(this.defs.point(c.cap, { kind: 'box', hx: 0.5, hy: CAP / 2, hz: 0.5 }, [0, c.top - CAP / 2, 0], { climate, attrs }));
      }
      const { first } = builder.add({
        position: [this.cx(c.x), 0, this.cx(c.z)], fixed: true, points: pts,
        connections: pts.length === 2 ? [[0, 1]] : [],
      });
      c.basePoint = pts.length === 2 || !c.cap ? first : -1;
      c.capPoint = c.cap ? first + pts.length - 1 : -1;
      this.surfaces.push({ x: c.x, z: c.z, y: c.top, support: c.cap ? c.capPoint : c.basePoint, base: c.basePoint, dynamic: false });
      this.bounds.minY = Math.min(this.bounds.minY, c.bottom);
      this.bounds.maxY = Math.max(this.bounds.maxY, c.top);
    }
    for (const l of this.liquidGrid.values()) {
      const material = l.kind === 'shallow' ? 'Shallows' : l.kind === 'deep' ? 'DeepWater' : l.kind === 'lava' ? 'Lava' : 'ThinIce';
      // 浅水的碰撞面在水面下 0.3（涉水），其余在液面处
      const top = l.kind === 'shallow' ? l.level - 0.3 : l.kind === 'ice' ? l.level : l.level - 0.04;
      const t = l.kind === 'ice' ? 0.09 : 0.06;
      const { first } = builder.add({
        position: [this.cx(l.x), 0, this.cx(l.z)], fixed: true,
        points: [this.defs.point(material, { kind: 'box', hx: 0.5, hy: t, hz: 0.5 }, [0, top - t, 0], { climate })],
      });
      l.point = first;
      this.surfaces.push({ x: l.x, z: l.z, y: top, support: first, dynamic: false, liquid: l.kind });
      this.bounds.minY = Math.min(this.bounds.minY, l.bed);
    }
    const terrainEnd = builder.pointCount;
    let heart: BuiltLevel['heart'] | undefined;
    for (const { desc, opts } of this.structures) {
      const { first } = builder.add(desc);
      this.register(desc, opts, first);
      if (desc === this.heartDesc) {
        const [x, y, z] = desc.position;
        heart = { x, y, z, point: first + this.defs.part('Heart', 'heart'), pedestal: first + this.defs.part('Heart', 'pedestal') };
      }
    }
    if (!heart) throw new Error(this.spec.id + ' 没有心核');
    if (!this.rifts.length) throw new Error(this.spec.id + ' 没有裂隙');
    const scene = builder.build(this.spec.id, { min: [0, this.bounds.minY, 0], max: [this.width, this.bounds.maxY, this.depth] });
    let minY = Infinity, maxY = -Infinity;
    for (const s of this.surfaces) { minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y); }
    return {
      spec: this.spec, scene, minY, maxY, width: this.width, depth: this.depth,
      columns: this.cols, liquids: [...this.liquidGrid.values()], liquidGrid: this.liquidGrid, surfaces: this.surfaces, blockers: this.blockers,
      hints: this.hints, heart, rifts: this.rifts, killY: Math.min(this.layout.killY ?? -6, this.bounds.minY - 4),
      objectCount: scene.objects.length, terrainEnd, decor: this.decor,
    };
  }

}
