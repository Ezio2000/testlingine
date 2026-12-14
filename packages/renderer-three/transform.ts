import { Quaternion, type Vector3 } from 'three';
import type { SimView } from '@ningine/game';

/** 只读姿态。宿主也能提供流式帧或自行构造的变换数组。 */
export interface Poses {
  readonly view: Pick<SimView, 'transformStride' | 'transforms'>;
  readonly previousTransforms?: ArrayLike<number>;
}

const previous = new Quaternion();

/** 动态物体和生物共用插值。刚生成的物体还没有上一帧的变换。 */
export function interpolate(source: Poses, alpha: number, object: number, position: Vector3, rotation?: Quaternion): void {
  const { transforms: t, transformStride } = source.view;
  const prev = source.previousTransforms, i = object * transformStride;
  position.set(t[i]!, t[i + 1]!, t[i + 2]!);
  rotation?.set(t[i + 3]!, t[i + 4]!, t[i + 5]!, t[i + 6]!);
  if (!prev || i + transformStride > prev.length || !(prev[i + 3] || prev[i + 4] || prev[i + 5] || prev[i + 6])) return;
  position.set(
    prev[i]! + (position.x - prev[i]!) * alpha,
    prev[i + 1]! + (position.y - prev[i + 1]!) * alpha,
    prev[i + 2]! + (position.z - prev[i + 2]!) * alpha,
  );
  if (rotation) rotation.copy(previous.fromArray(prev, i + 3).slerp(rotation, alpha));
}
