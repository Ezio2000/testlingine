import type { ObjectDesc, PointDesc, Quat, SceneBounds, ShapeDesc } from './sceneTypes';

const IDENTITY = [0, 0, 0, 1] as const;

// 场景构建和运行时共用同一运算顺序。模拟热路径直接读列，不分配向量。
export function transformPoint(out: { [index: number]: number }, x: number, y: number, z: number,
  qx: number, qy: number, qz: number, qw: number, vx: number, vy: number, vz: number): void {
  // v' = v + 2w(q × v) + 2 q × (q × v)
  const cx = qy * vz - qz * vy;
  const cy = qz * vx - qx * vz;
  const cz = qx * vy - qy * vx;
  out[0] = x + vx + 2 * (qw * cx + qy * cz - qz * cy);
  out[1] = y + vy + 2 * (qw * cy + qz * cx - qx * cz);
  out[2] = z + vz + 2 * (qw * cz + qx * cy - qy * cx);
}

export function worldPosition(desc: ObjectDesc, point: PointDesc): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  transformPoint(out, ...desc.position, ...(desc.rotation ?? IDENTITY), ...point.position);
  return out;
}

export function halfExtents(shape: ShapeDesc, rotation?: Quat): [number, number, number] {
  if (shape.kind === 'sphere') return [shape.radius, shape.radius, shape.radius];
  if (!rotation) return [shape.hx, shape.hy, shape.hz];
  // 旋转后的轴对齐包围盒
  const [x, y, z, w] = rotation;
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
  const { hx, hy, hz } = shape;
  const extent = (i: number) => Math.abs(m[i]!) * hx + Math.abs(m[i + 1]!) * hy + Math.abs(m[i + 2]!) * hz;
  return [extent(0), extent(3), extent(6)];
}

function compose(a: Quat, b: Quat): Quat {
  const [x, y, z, w] = a, [i, j, k, r] = b;
  return [w * i + x * r + y * k - z * j, w * j - x * k + y * r + z * i,
    w * k + x * j - y * i + z * r, w * r - x * i - y * j - z * k];
}

/** 物体与部位的旋转都计入世界空间半尺寸。 */
export function worldHalfExtents(object: ObjectDesc, p: PointDesc) {
  const rotation = object.rotation && p.rotation ? compose(object.rotation, p.rotation) : object.rotation ?? p.rotation;
  return halfExtents(p.shape, rotation);
}

/** 场景初始包围盒，计入物体和部位各自的旋转。 */
export function sceneBounds(objects: readonly ObjectDesc[]): SceneBounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const object of objects) for (const p of object.points) {
    const center = worldPosition(object, p);
    const half = worldHalfExtents(object, p);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, center[i]! - half[i]!);
      max[i] = Math.max(max[i]!, center[i]! + half[i]!);
    }
  }
  if (min[0] === Infinity) throw new Error('空场景需要显式提供 bounds');
  return { min, max };
}
