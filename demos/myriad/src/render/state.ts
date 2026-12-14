// 每个部位点的状态写进一张数据纹理，所有着色器按点编号读取：
// 第一个像素 r=热度 g=燃烧 b=焦黑 a=潮湿；第二个像素 r=霜冻 g=带电 b=受击 a=存活。
import { PointTexture } from '@ningine/renderer-three';
import type { SimView } from '@ningine/core';
import type { Game } from '@ningine/game';
import type { Defs } from '../core/defs';

export const STATE_COLUMNS = 256;

export class StateTexture extends PointTexture {
  readonly hit = new Map<number, number>();

  constructor(capacity = 8192) { super(STATE_COLUMNS, 2, capacity); }

  bind(driver: Game, defs: Defs): void {
    this.subscribe(driver, { attributes: ['Charge', 'Temperature', 'Wet'], writes: true });
    this.hit.clear();
    this.update(driver.view, defs, 0);
  }

  update(view: SimView, defs: Defs, dt: number): void {
    const n = view.pointCount, A = defs.attr, T = defs.tag;
    this.syncPoints(n, (p, o) => {
      const d = this.data;
      if (!view.pointAlive[p]) { d.fill(0, o, o + 8); return; }
      const temp = view.attribute(p, A.Temperature) ?? 20;
      const burning = view.hasTag(p, T.Burning);
      const frozen = view.hasTag(p, T.Frozen);
      d[o] = Math.max(0, Math.min(255, (temp - 140) / 700 * 255));
      d[o + 1] = burning ? 255 : 0;
      d[o + 2] = view.hasTag(p, T.Charred) ? 255 : 0;
      d[o + 3] = Math.min(255, (view.attribute(p, A.Wet) ?? 0) * 255);
      d[o + 4] = frozen ? 255 : Math.max(0, Math.min(200, (4 - temp) / 26 * 200));
      const charge = view.attribute(p, A.Charge) ?? 0;
      d[o + 5] = Math.min(255, charge / 90 * 255);
      d[o + 7] = 255;
    });
    if (!this.hit.size) return;
    const d = this.data;
    for (const [p, v] of this.hit) {
      const nv = v - dt * 4;
      if (nv <= 0 || !view.pointAlive[p]) {
        this.hit.delete(p);
        if (p < n) d[p * 8 + 6] = 0;
        continue;
      }
      this.hit.set(p, nv);
      d[p * 8 + 6] = Math.min(255, nv * 255);
    }
    this.texture.needsUpdate = true;
  }
}

/** 着色器里按点编号取状态 */
export const STATE_GLSL = /* glsl */ `
uniform sampler2D uState;
void readState(float id, out vec4 a, out vec4 b) {
  int i = int(id + 0.5);
  int x = (i % ${STATE_COLUMNS}) * 2, y = i / ${STATE_COLUMNS};
  a = texelFetch(uState, ivec2(x, y), 0);
  b = texelFetch(uState, ivec2(x + 1, y), 0);
}
`;
