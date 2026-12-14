import { BufferGeometry, Float32BufferAttribute } from 'three';

interface Column { top: number; bottom: number }

export interface ColumnGrid<T extends Column> {
  cell(x: number, z: number): T | null;
  bevel: number;
  /** 省略时保留所有可见侧面和高度差。 */
  minStep?: number;
  minSide?: number;
  minOverhang?: number;
  /** 仅在生成顶点时调用，便于按顶点顺序附加自定义属性。 */
  top?(cell: T, x: number, z: number, dx: number, dz: number, edge: boolean): void;
  side?(cell: T, neighbor: T | null, lower: boolean, upperVertex: boolean): void;
}

/** 生成方形区块内的柱体顶面和外露侧面。查询区块外的相邻格以消除接缝。 */
export function columnGeometry<T extends Column>(x0: number, z0: number, size: number, grid: ColumnGrid<T>): BufferGeometry | undefined {
  const { bevel: b, minStep = 0, minSide = 0, minOverhang = 0 } = grid;
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('区块尺寸无效');
  if (!(b >= 0 && b < 0.5)) throw new RangeError('倒角范围应为 [0, 0.5)');
  const pos: number[] = [], nor: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    pos.push(...a, ...b, ...c);
    nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  };
  for (let z = z0; z < z0 + size; z++) {
    for (let x = x0; x < x0 + size; x++) {
      const cell = grid.cell(x, z);
      if (!cell) continue;
      const { top, bottom } = cell;
      const sides = [
        { n: grid.cell(x - 1, z), a: [x, z], b: [x, z + 1] },
        { n: grid.cell(x + 1, z), a: [x + 1, z + 1], b: [x + 1, z] },
        { n: grid.cell(x, z - 1), a: [x + 1, z], b: [x, z] },
        { n: grid.cell(x, z + 1), a: [x, z + 1], b: [x + 1, z + 1] },
      ];
      const exposed = sides.map(({ n }) => !n || n.top < top - minStep);
      const xs = b ? [x, x + b, x + 1 - b, x + 1] : [x, x + 1];
      const zs = b ? [z, z + b, z + 1 - b, z + 1] : [z, z + 1];
      const last = xs.length - 1;
      const vertex = (i: number, j: number) => {
        const drop = i === 0 && exposed[0] || i === last && exposed[1] || j === 0 && exposed[2] || j === last && exposed[3];
        grid.top?.(cell, x, z, i * 2 < last ? -1 : 1, j * 2 < last ? -1 : 1, !i || !j || i === last || j === last);
        return [xs[i]!, drop ? top - b : top, zs[j]!];
      };
      for (let j = 0; j < last; j++) {
        for (let i = 0; i < last; i++) {
          tri(vertex(i, j), vertex(i, j + 1), vertex(i + 1, j + 1));
          tri(vertex(i, j), vertex(i + 1, j + 1), vertex(i + 1, j));
        }
      }
      for (const [i, f] of sides.entries()) {
        if (!exposed[i]) continue;
        const side = (lo: number, hi: number, lower: boolean) => {
          const a = [f.a[0]!, lo, f.a[1]!], b = [f.b[0]!, lo, f.b[1]!];
          const d = [f.a[0]!, hi, f.a[1]!], e = [f.b[0]!, hi, f.b[1]!];
          tri(a, b, e);
          tri(a, e, d);
          if (grid.side) {
            for (const up of [false, false, true, false, true, true]) grid.side(cell, f.n, lower, up);
          }
        };
        const low = f.n ? Math.max(bottom, f.n.top) : bottom;
        if (top - b - low > minSide) side(low, top - b, false);
        // 悬空的邻格还会露出一段下侧面。
        if (f.n && f.n.bottom > bottom + minOverhang) side(bottom, Math.min(f.n.bottom, top - b), true);
      }
    }
  }
  if (!pos.length) return;
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}
