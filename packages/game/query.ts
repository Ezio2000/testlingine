import { sceneBounds, type ObjectDesc, type SceneBounds, type Vec3 } from '@ningine/core';
import type { Game } from './index';

/** 点查询按形状中心判断。迭代期间不要推进模拟，嵌套查询各用一份候选缓存。 */
export class GameQuery {
  private readonly buffers: Int32Array[] = [];
  private readonly vector = [0, 0, 0];
  private readonly hit = { body: -1, distance: 0 };
  constructor(private readonly game: Game) {}

  /** 事件与动作使用的世界坐标快照。 */
  position(point: number) {
    const v = this.vector;
    this.game.view.pointPosition(point, v);
    return { x: v[0]!, y: v[1]!, z: v[2]! };
  }

  /** 同步点坐标和当前所属刚体的线速度，供系统批量刷新派生数据。 */
  motion(point: number, out: { object: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }): void {
    const { view } = this.game, v = this.vector;
    out.object = view.pointObject[point]!;
    view.pointPosition(point, v);
    out.x = v[0]!; out.y = v[1]!; out.z = v[2]!;
    view.objectVelocity(out.object, v);
    out.vx = v[0]!; out.vy = v[1]!; out.vz = v[2]!;
  }

  *nearby(center: number | Vec3, radius: number): IterableIterator<number> {
    if (!Number.isFinite(radius) || radius < 0) throw new RangeError('无效查询半径');
    const v = this.game.view;
    let ids = this.buffers.pop();
    if (!ids || ids.length < v.pointCount) ids = new Int32Array(v.pointCount * 2);
    try {
      const n = typeof center === 'number' ? v.nearby(center, radius, ids) : v.nearbyAt(...center, radius, ids);
      for (let i = 0; i < n; i++) yield ids[i]!;
    } finally { this.buffers.push(ids); }
  }

  *cylinder(center: Vec3, radius: number, halfHeight: number): IterableIterator<number> {
    if (radius < 0 || halfHeight < 0) throw new RangeError('无效圆柱尺寸');
    const p = [0, 0, 0];
    for (const id of this.nearby(center, Math.hypot(radius, halfHeight) * (1 + Number.EPSILON))) {
      this.game.view.pointPosition(id, p);
      if (Math.abs(p[1]! - center[1]) <= halfHeight && Math.hypot(p[0]! - center[0], p[2]! - center[2]) <= radius) yield id;
    }
  }

  *box(center: Vec3, half: Vec3): IterableIterator<number> {
    if (half.some(x => x < 0)) throw new RangeError('无效盒形尺寸');
    const p = [0, 0, 0];
    for (const id of this.nearby(center, Math.hypot(...half) * (1 + Number.EPSILON))) {
      this.game.view.pointPosition(id, p);
      if (half.every((extent, axis) => Math.abs(p[axis]! - center[axis]!) <= extent)) yield id;
    }
  }

  nearest(center: Vec3, radius: number, accept?: (point: number) => boolean): number | null {
    let best: number | null = null, distance = Infinity;
    const p = [0, 0, 0];
    for (const id of this.nearby(center, radius)) {
      if (accept && !accept(id)) continue;
      this.game.view.pointPosition(id, p);
      const d = Math.hypot(p[0]! - center[0], p[1]! - center[1], p[2]! - center[2]);
      if (d < distance) { best = id; distance = d; }
    }
    return best;
  }

  /** 按刚体原点筛选，拆分后的每个动态物体至多出现一次。 */
  *dynamicWithin(center: Vec3, radius: number) {
    if (!Number.isFinite(radius) || radius < 0 || !center.every(Number.isFinite)) throw new RangeError('无效动态物体查询');
    const { transforms: t, transformStride } = this.game.view;
    for (const o of this.game.dynamicObjects) {
      const i = o * transformStride;
      const dx = t[i]! - center[0], dy = t[i + 1]! - center[1], dz = t[i + 2]! - center[2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance <= radius) yield { object: o, dx, dy, dz, distance };
    }
  }

  groundAt(x: number, z: number, from: number, depth: number): number | null {
    if (![x, z, from, depth].every(Number.isFinite) || depth < 0) throw new RangeError('无效地面查询');
    return this.game.view.raycast(x, from, z, 0, -1, 0, depth, this.hit) ? from - this.hit.distance : null;
  }

  /** 按当前归属计算世界包围盒，包含物体与部位的旋转。 */
  private bounds(o: number, points: readonly number[]): SceneBounds {
    const v = this.game.view, t = v.transforms, i = o * v.transformStride;
    const local = new Float64Array(v.transformStride);
    const desc: ObjectDesc = {
      position: [t[i]!, t[i + 1]!, t[i + 2]!], rotation: [t[i + 3]!, t[i + 4]!, t[i + 5]!, t[i + 6]!],
      points: points.map(p => {
        v.pointLocalTransform(p, local);
        return {
          shape: v.pointShape(p), material: v.pointMaterial[p]!,
          position: [local[0]!, local[1]!, local[2]!], rotation: [local[3]!, local[4]!, local[5]!, local[6]!],
        };
      }),
    };
    return sceneBounds([desc]);
  }

  objectBounds(object: number): SceneBounds | null {
    const points = this.game.view.objectPoints(object);
    return points.length ? this.bounds(object, points) : null;
  }

  pointBounds(point: number): SceneBounds | null {
    const v = this.game.view;
    return v.pointAlive[point] ? this.bounds(v.pointObject[point]!, [point]) : null;
  }
}
