import { worldHalfExtents, worldPosition, sceneBounds, type ObjectDesc, type PointDesc, type Quat, type SceneData, type Vec3 } from '@ningine/core';
import type { PrefabOptions, Project } from './project';

export function quatY(angle: number): Quat {
  return [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
}

/** 按输入顺序和 +X、+Y、+Z 顺序连接相邻格，每条边只生成一次。 */
export function gridConnections(cells: readonly Vec3[]): [number, number][] {
  const ids = new Map(cells.map((cell, i) => [cell.join(','), i]));
  if (ids.size !== cells.length) throw new Error('格子坐标重复');
  const edges: [number, number][] = [];
  cells.forEach(([x, y, z], i) => {
    for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const) {
      const j = ids.get(`${x + dx},${y + dy},${z + dz}`);
      if (j !== undefined) edges.push([i, j]);
    }
  });
  return edges;
}

interface ShapeOptions {
  position: Vec3;
  rotation?: Quat;
  fixed?: boolean;
  attributes?: Record<string, number>;
  addTags?: readonly string[];
}

/** 按追加顺序生成 SceneData。返回的编号仅对应初始场景，运行中归属以 view 为准。 */
export class SceneBuilder {
  private readonly objects: ObjectDesc[] = [];
  private count = 0;

  constructor(private readonly project: Project) {}

  get pointCount() { return this.count; }

  add(desc: ObjectDesc) {
    const first = this.count;
    const object = this.objects.push(desc) - 1;
    this.count += desc.points.length;
    return { object, first };
  }

  prefab(name: string, options?: PrefabOptions) {
    const ref = this.add(this.project.instantiate(name, options));
    return { ...ref, part: (part: string) => ref.first + this.project.part(name, part) };
  }

  private shape(material: string, shape: PointDesc['shape'], options: ShapeOptions) {
    const { attributes, addTags, ...body } = options;
    const point = this.project.createPoint(material, shape, [0, 0, 0], { attributes, addTags });
    return this.add({ ...body, points: [point] });
  }

  box(material: string, options: ShapeOptions & { halfExtents: Vec3 }) {
    const { halfExtents: [hx, hy, hz], ...body } = options;
    if (![hx, hy, hz].every(x => Number.isFinite(x) && x > 0)) throw new RangeError('无效半边长');
    return this.shape(material, { kind: 'box', hx, hy, hz }, body);
  }

  sphere(material: string, options: ShapeOptions & { radius: number }) {
    const { radius, ...body } = options;
    if (!Number.isFinite(radius) || radius <= 0) throw new RangeError('无效半径');
    return this.shape(material, { kind: 'sphere', radius }, body);
  }

  build(name: string, bounds = sceneBounds(this.objects)): SceneData {
    return { name, bounds, objects: this.objects.slice() };
  }
}

/** 多个长方体组成的独立刚体。显式保留格子顺序与连接，便于绑定可破坏部位。 */
export function blockGrid(cells: readonly Vec3[], half: Vec3,
  create: (shape: PointDesc['shape'], local: Vec3) => PointDesc, connections = gridConnections(cells)) {
  if (!cells.length || !half.every(v => Number.isFinite(v) && v > 0)) throw new RangeError('无效格子或半尺寸');
  const [ox, oy, oz] = cells[0]!;
  const [hx, hy, hz] = half;
  const points = cells.map(([x, y, z]) => create({ kind: 'box', hx, hy, hz }, [x - ox, y - oy, z - oz]));
  return { points, connections };
}

/** 行优先铺设 XZ 矩形，每格先连接左侧、再连接上一行。 */
export function panel(columns: number, rows: number, half: Vec3, create: Parameters<typeof blockGrid>[2]) {
  if (![columns, rows].every(v => Number.isSafeInteger(v) && v > 0)) throw new RangeError('无效行列数');
  const cells: Vec3[] = [], connections: [number, number][] = [];
  for (let z = 0; z < rows; z++) for (let x = 0; x < columns; x++) {
    const i = cells.length;
    cells.push([x, 0, z]);
    if (x) connections.push([i - 1, i]);
    if (z) connections.push([i - columns, i]);
  }
  return blockGrid(cells, half, create, connections);
}

/** 在登记支撑面与障碍时复用部位的世界空间包围盒。 */
export function eachPartBounds(desc: ObjectDesc, visit: (part: number, bounds: {
  minX: number; maxX: number; minZ: number; maxZ: number; bottom: number; top: number;
}) => void): void {
  desc.points.forEach((p, i) => {
    const [x, y, z] = worldPosition(desc, p);
    const [hx, hy, hz] = worldHalfExtents(desc, p);
    visit(i, { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz, top: y + hy, bottom: y - hy });
  });
}
