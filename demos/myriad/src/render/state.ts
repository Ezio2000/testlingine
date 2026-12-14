// 每个部位点的状态写进一张数据纹理，所有着色器按点编号读取：
// 第一个像素 r=热度 g=燃烧 b=焦黑 a=潮湿；第二个像素 r=霜冻 g=带电 b=受击 a=存活。
import { PointTexture } from '@ningine/renderer-three';
import type { Picture } from '../picture';

export const STATE_COLUMNS = 256;

export class StateTexture extends PointTexture {
  readonly hit = new Map<number, number>();

  constructor(capacity = 8192) { super(STATE_COLUMNS, 2, capacity); }

  bind(frame: Picture): void {
    this.subscribe(frame.changes());
    this.hit.clear();
    this.update(frame, 0);
  }

  update(frame: Picture, dt: number): void {
    this.syncPoints(frame.pointCount, (p, o) => frame.surface(p, this.data, o));
    this.fadeChannel(6, this.hit, dt * 4, frame.pointAlive);
  }
}
