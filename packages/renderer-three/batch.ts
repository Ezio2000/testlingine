import { InstancedBufferAttribute, InstancedMesh, type BufferGeometry, type Material, type Matrix4, type Scene } from 'three';

interface BatchOptions {
  capacity?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** 除 aPoint 外的每实例数据，如随机种子或动画参数。 */
  attribute: string;
  size: 1 | 2 | 3 | 4;
}

/** 按帧写入矩阵与部位点。批次拥有几何体副本，原几何体和材质由调用方管理。 */
export class PointBatch {
  private mesh: InstancedMesh;
  private points: InstancedBufferAttribute;
  private values: InstancedBufferAttribute;
  count = 0;
  get capacity() { return this.points.count; }

  constructor(private scene: Scene, private geometry: BufferGeometry,
    private material: Material, private options: BatchOptions) {
    const { capacity = 32, size } = options;
    if (!Number.isSafeInteger(capacity) || capacity <= 0) throw new RangeError('实例容量必须为正整数');
    this.points = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.values = new InstancedBufferAttribute(new Float32Array(capacity * size), size);
    this.mesh = this.make();
  }

  private make(): InstancedMesh {
    const g = this.geometry.clone();
    g.setAttribute('aPoint', this.points);
    g.setAttribute(this.options.attribute, this.values);
    const m = new InstancedMesh(g, this.material, this.capacity);
    m.frustumCulled = false;
    m.castShadow = this.options.castShadow ?? true;
    m.receiveShadow = this.options.receiveShadow ?? true;
    m.count = 0;
    this.scene.add(m);
    return m;
  }

  private grow(): void {
    const expand = (a: InstancedBufferAttribute) => {
      const data = new Float32Array(a.array.length * 2);
      data.set(a.array);
      return new InstancedBufferAttribute(data, a.itemSize);
    };
    const old = this.mesh;
    this.points = expand(this.points);
    this.values = expand(this.values);
    this.mesh = this.make();
    this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    old.removeFromParent();
    old.geometry.dispose();
    old.dispose();
  }

  add(matrix: Matrix4, point: number, x: number, y = 0, z = 0, w = 0): void {
    if (this.count === this.capacity) this.grow();
    const i = this.count++;
    this.mesh.setMatrixAt(i, matrix);
    this.points.setX(i, point);
    switch (this.values.itemSize) {
      case 1: this.values.setX(i, x); break;
      case 2: this.values.setXY(i, x, y); break;
      case 3: this.values.setXYZ(i, x, y, z); break;
      case 4: this.values.setXYZW(i, x, y, z, w); break;
    }
  }

  finish(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.points.needsUpdate = this.values.needsUpdate = true;
    this.count = 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
