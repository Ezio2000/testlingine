// 每个部位点的状态写进一张数据纹理，所有着色器按点编号读取：
// 第一个像素 r=热度 g=燃烧 b=焦黑 a=潮湿；第二个像素 r=霜冻 g=带电 b=受击 a=存活。
import { DataTexture, NearestFilter, RGBAFormat, UnsignedByteType } from 'three';
import type { SimView } from '@ningine/core';
import type { Defs } from '../core/defs';

export const STATE_COLUMNS = 256;

export class StateTexture {
  texture: DataTexture;
  private data: Uint8Array;
  private rows: number;
  /** 受击闪光（由宿主写入，逐帧衰减） */
  readonly hit = new Map<number, number>();
  /** 上次更新时正在燃烧、带电的点 */
  readonly burning: number[] = [];
  readonly charged: number[] = [];

  constructor(capacity = 8192) {
    this.rows = Math.ceil(capacity / STATE_COLUMNS);
    this.data = new Uint8Array(STATE_COLUMNS * 2 * this.rows * 4);
    this.texture = this.make();
  }

  private make(): DataTexture {
    const t = new DataTexture(this.data, STATE_COLUMNS * 2, this.rows, RGBAFormat, UnsignedByteType);
    t.minFilter = t.magFilter = NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }

  private ensure(points: number): void {
    if (points <= this.rows * STATE_COLUMNS) return;
    const rows = Math.ceil(points * 1.5 / STATE_COLUMNS);
    const next = new Uint8Array(STATE_COLUMNS * 2 * rows * 4);
    next.set(this.data);
    this.data = next;
    this.rows = rows;
    const old = this.texture;
    this.texture = this.make();
    this.onResize?.(this.texture);
    old.dispose();
  }
  onResize?: (t: DataTexture) => void;

  update(view: SimView, defs: Defs, dt: number): void {
    const n = view.pointCount;
    this.ensure(n);
    const d = this.data, A = defs.attr, T = defs.tag;
    this.burning.length = 0;
    this.charged.length = 0;
    for (let p = 0; p < n; p++) {
      const o = p * 8;
      if (!view.pointAlive[p]) { d[o + 7] = 0; continue; }
      const temp = view.attribute(p, A.Temperature) ?? 20;
      const burning = view.hasTag(p, T.Burning);
      const frozen = view.hasTag(p, T.Frozen);
      d[o] = Math.max(0, Math.min(255, (temp - 140) / 700 * 255));
      d[o + 1] = burning ? 255 : 0;
      if (burning) this.burning.push(p);
      d[o + 2] = view.hasTag(p, T.Charred) ? 255 : 0;
      d[o + 3] = Math.min(255, (view.attribute(p, A.Wet) ?? 0) * 255);
      d[o + 4] = frozen ? 255 : Math.max(0, Math.min(200, (4 - temp) / 26 * 200));
      const charge = view.attribute(p, A.Charge) ?? 0;
      d[o + 5] = Math.min(255, charge / 90 * 255);
      if (charge > 30) this.charged.push(p);
      d[o + 6] = 0;
      d[o + 7] = 255;
    }
    for (const [p, v] of this.hit) {
      const nv = v - dt * 4;
      if (nv <= 0 || p >= n) { this.hit.delete(p); continue; }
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
