import { type BufferGeometry, type Material, Matrix4, Quaternion, type Scene, Vector3 } from 'three';
import type { SimView } from '@ningine/game';
import { PointBatch } from './batch';
import { interpolate, type Poses } from './transform';

export interface PartSource extends Poses {
  readonly liveObjects: Iterable<number>;
  readonly view: Poses['view'] & Pick<SimView, 'objectPoints' | 'pointShape' | 'pointPosition' | 'pointLocalTransform'>;
}

export interface PartModel {
  geometry: () => BufferGeometry;
  /** 每个批次创建一次，随批次释放。着色器可以读取 aPoint 和 aSeed。 */
  material: () => Material;
  extra?: [number, number, number];
  shadow?: boolean;
}

class Batch extends PointBatch {
  constructor(scene: Scene, geometry: BufferGeometry, private surface: Material, readonly spec: PartModel) {
    super(scene, geometry, surface, { attribute: 'aSeed', size: 1, castShadow: spec.shadow });
  }

  override dispose(): void { super.dispose(); this.surface.dispose(); }
}

/** 依部位缓存几何体、局部变换与材质批次。由实时归属决定世界变换。 */
export class PartMeshes {
  readonly aim = new Map<number, number>();
  private readonly batches = new Map<string, Batch>();
  private readonly parts: ({ batch: Batch; local: Matrix4 } | null | undefined)[] = [];
  private readonly matrix = new Matrix4();
  private readonly world = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly scale = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly scratch: number[] = [];
  private readonly position = [0, 0, 0];

  constructor(private scene: Scene, private model: (key: string) => PartModel) {}

  private bindPart(source: PartSource, p: number, key: string | null) {
    if (key === null) return null;
    let batch = this.batches.get(key);
    if (!batch) {
      const spec = this.model(key);
      batch = new Batch(this.scene, spec.geometry(), spec.material(), spec);
      this.batches.set(key, batch);
    }
    const shape = source.view.pointShape(p);
    if (shape.kind === 'box') this.scale.set(shape.hx * 2, shape.hy * 2, shape.hz * 2);
    else this.scale.setScalar(shape.radius);
    if (batch.spec.extra) this.scale.multiply(this.v.fromArray(batch.spec.extra));
    source.view.pointLocalTransform(p, this.scratch);
    const local = new Matrix4().compose(this.v.fromArray(this.scratch), this.q.fromArray(this.scratch, 3), this.scale);
    return { batch, local };
  }

  /** keyOf 对每个点调用一次。返回 null 跳过。换局或改变映射后调用 rebind。 */
  sync(source: PartSource, alpha: number, keyOf: (point: number) => string | null, skipObject?: (firstPoint: number) => boolean): void {
    for (const o of source.liveObjects) {
      const points = source.view.objectPoints(o);
      if (!points.length || skipObject?.(points[0]!)) continue;
      interpolate(source, alpha, o, this.v, this.q);
      this.world.compose(this.v, this.q, this.scale.setScalar(1));
      for (const p of points) {
        let part = this.parts[p];
        if (part === undefined) this.parts[p] = part = this.bindPart(source, p, keyOf(p));
        if (!part) continue;
        const yaw = this.aim.get(p);
        if (yaw === undefined) this.matrix.multiplyMatrices(this.world, part.local);
        else {
          source.view.pointPosition(p, this.position);
          this.matrix.compose(this.v.fromArray(this.position), this.q.setFromAxisAngle(this.up, yaw), this.scale.setFromMatrixScale(part.local));
        }
        part.batch.add(this.matrix, p, (p * 0.6180339) % 1);
      }
    }
    for (const batch of this.batches.values()) batch.finish();
  }

  rebind(): void {
    this.parts.length = 0;
    this.aim.clear();
  }

  dispose(): void {
    this.rebind();
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
  }
}
