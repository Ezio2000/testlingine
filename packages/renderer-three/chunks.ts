import { type Scene, type Mesh } from 'three';

/** 以格子为单位标脏，批量替换受影响的几何体。多个区块可共用材质。 */
export class ChunkMeshes {
  readonly meshes = new Map<number, Mesh>();
  private readonly dirty = new Set<number>();
  private readonly columns: number;
  private readonly rows: number;

  constructor(private scene: Scene, width: number, depth: number, private size: number,
    private build: (cx: number, cz: number) => Mesh | undefined) {
    if (![width, depth, size].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError('区块尺寸无效');
    this.columns = Math.ceil(width / size);
    this.rows = Math.ceil(depth / size);
    for (let i = 0; i < this.columns * this.rows; i++) this.dirty.add(i);
  }

  invalidate(x: number, z: number): void {
    const cx = Math.floor(x / this.size), cz = Math.floor(z / this.size);
    if (cx >= 0 && cx < this.columns && cz >= 0 && cz < this.rows) this.dirty.add(cz * this.columns + cx);
  }

  flush(): void {
    for (const key of this.dirty) {
      const old = this.meshes.get(key);
      const mesh = this.build(key % this.columns, Math.floor(key / this.columns));
      if (old) { old.removeFromParent(); old.geometry.dispose(); this.meshes.delete(key); }
      if (mesh) { this.scene.add(mesh); this.meshes.set(key, mesh); }
    }
    this.dirty.clear();
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) { mesh.removeFromParent(); mesh.geometry.dispose(); }
    this.meshes.clear();
    this.dirty.clear();
  }
}

/** 支撑点驱动的稀疏网格。派生类准备好材质后调用 chunks.flush() 创建首帧。 */
export abstract class GridMeshes<T> {
  protected readonly chunks: ChunkMeshes;
  private readonly alive: Uint8Array;
  private readonly supports = new Map<number, number[]>();
  private readonly changed = new Set<number>();
  get meshes() { return this.chunks.meshes; }

  constructor(scene: Scene, protected width: number, protected depth: number,
    private cells: readonly (T | null)[], protected chunkSize: number, pointOf: (cell: T) => number) {
    if (cells.length !== width * depth) throw new Error('网格尺寸与格子数量不匹配');
    this.chunks = new ChunkMeshes(scene, width, depth, chunkSize, (x, z) => this.build(x, z));
    this.alive = new Uint8Array(cells.length).fill(1);
    cells.forEach((cell, i) => {
      if (cell === null) return;
      const point = pointOf(cell);
      if (point < 0) return;
      const indices = this.supports.get(point);
      if (indices) indices.push(i);
      else this.supports.set(point, [i]);
    });
  }

  protected abstract build(cx: number, cz: number): Mesh | undefined;

  protected cell(x: number, z: number, includeRemoved = false): T | null {
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return null;
    const i = z * this.width + x;
    return includeRemoved || this.alive[i] ? this.cells[i]! : null;
  }

  bind(view: { readonly pointAlive: ArrayLike<number> }): void {
    for (const point of this.supports.keys()) this.changed.add(point);
    this.sync(view);
  }

  removed(point: number): void {
    if (this.supports.has(point)) this.changed.add(point);
  }

  /** 支撑点移除或换局时，只重建自身和相邻的区块。 */
  sync(view: { readonly pointAlive: ArrayLike<number> }): void {
    if (!this.changed.size) return;
    for (const point of this.changed) {
      const alive = view.pointAlive[point] === 1 ? 1 : 0;
      for (const i of this.supports.get(point)!) {
        if (alive === this.alive[i]) continue;
        this.alive[i] = alive;
        const x = i % this.width, z = Math.floor(i / this.width);
        for (const [dx, dz] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          this.chunks.invalidate(x + dx, z + dz);
        }
      }
    }
    this.changed.clear();
    this.chunks.flush();
  }

  dispose(): void {
    this.chunks.dispose();
  }
}
