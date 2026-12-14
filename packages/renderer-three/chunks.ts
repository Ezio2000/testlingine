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
