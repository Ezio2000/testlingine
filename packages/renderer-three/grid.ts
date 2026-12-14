import { BufferGeometry, Float32BufferAttribute, Matrix4, Quaternion, Vector3 } from 'three';

export interface GridTile { x: number; z: number; y: number; depth: number; point: number }

/** 水平单位格。每个角保存与相邻格的边界标记、厚度及部位编号。 */
export function tileGeometry(tiles: readonly GridTile[], occupied: (x: number, z: number) => boolean): BufferGeometry {
  const pos: number[] = [], points: number[] = [], boundary: number[] = [], depth: number[] = [];
  for (const tile of tiles) {
    for (const [dx, dz] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const) {
      const x = tile.x + dx, z = tile.z + dz;
      pos.push(x, tile.y, z);
      points.push(tile.point);
      depth.push(tile.depth);
      boundary.push(occupied(x - 1, z - 1) || occupied(x, z - 1) || occupied(x - 1, z) || occupied(x, z) ? 1 : 0);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('aPoint', new Float32BufferAttribute(points, 1));
  g.setAttribute('aBoundary', new Float32BufferAttribute(boundary, 1));
  g.setAttribute('aDepth', new Float32BufferAttribute(depth, 1));
  g.computeBoundingSphere();
  return g;
}

/** 每个格子按给定密度和种子采样。模型朝向和缩放写入可直接上传的实例矩阵。 */
export function scatter<T extends { x: number; y: number; z: number; density: number }>(
  cells: Iterable<T>, seed: number, options: {
    inset: number; variation: number; minScale: number; maxScale: number;
    stretch?: (index: number) => number;
  }, onInstance: (cell: T) => void,
): number[] {
  const { inset, variation, minScale, maxScale, stretch } = options;
  const matrices: number[] = [];
  const matrix = new Matrix4(), position = new Vector3(), size = new Vector3();
  const q = new Quaternion(), up = new Vector3(0, 1, 0);
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const c of cells) {
    const count = Math.round(c.density * (1 - variation + rnd() * (2 * variation)));
    for (let i = 0; i < count; i++) {
      position.set(c.x + inset + rnd() * (1 - 2 * inset), c.y, c.z + inset + rnd() * (1 - 2 * inset));
      const scale = minScale + rnd() * (maxScale - minScale);
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      const height = scale * (stretch?.(matrices.length / 16) ?? 1);
      matrix.compose(position, q, size.set(scale, height, scale)).toArray(matrices, matrices.length);
      onInstance(c);
    }
  }
  return matrices;
}
