import { DataTexture, NearestFilter, RGBAFormat, UnsignedByteType } from 'three';
/** 每个消费者独占一份脏点，刷新后可清空。 */
export interface PointUpdates {
  readonly pending: Set<number>;
  dispose(): void;
}

/** 按部位编号排列的 RGBA8 纹理。每点占连续的 pixels 个像素，列数以点计。 */
export abstract class PointTexture {
  texture: DataTexture;
  protected data: Uint8Array;
  private rows: number;
  private changes?: PointUpdates;

  constructor(readonly columns: number, readonly pixels: number, capacity = 8192) {
    if (![columns, pixels, capacity].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError('纹理尺寸无效');
    this.rows = Math.ceil(capacity / this.columns);
    this.data = new Uint8Array(this.columns * this.pixels * this.rows * 4);
    this.texture = this.make();
  }

  private make(): DataTexture {
    const t = new DataTexture(this.data, this.columns * this.pixels, this.rows, RGBAFormat, UnsignedByteType);
    t.minFilter = t.magFilter = NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }

  private ensure(points: number): void {
    if (points <= this.rows * this.columns) return;
    const rows = Math.ceil(points * 1.5 / this.columns);
    const next = new Uint8Array(this.columns * this.pixels * rows * 4);
    next.set(this.data);
    this.data = next;
    this.rows = rows;
    const old = this.texture;
    this.texture = this.make();
    this.onResize?.(this.texture);
    old.dispose();
  }
  onResize?: (t: DataTexture) => void;

  protected subscribe(changes: PointUpdates): void {
    this.changes?.dispose();
    this.changes = changes;
    this.data.fill(0);
    if (!this.changes.pending.size) this.texture.needsUpdate = true;
  }

  protected syncPoints(gamePointCount: number, write: (point: number, offset: number) => void): void {
    const pending = this.changes?.pending;
    if (!pending?.size) return;
    this.ensure(gamePointCount);
    for (const point of pending) write(point, point * this.pixels * 4);
    pending.clear();
    this.texture.needsUpdate = true;
  }

  /** 将瞬时强度按固定步幅衰减并写回一个字节通道。过期或已失效的点同时从集合移除。 */
  protected fadeChannel(channel: number, values: Map<number, number>, decay: number, alive: ArrayLike<number>): void {
    if (!values.size) return;
    const stride = this.pixels * 4;
    if (!Number.isInteger(channel) || channel < 0 || channel >= stride) throw new RangeError('无效纹理通道');
    for (const [point, value] of values) {
      const next = alive[point] ? Math.max(0, value - decay) : 0;
      if (next) values.set(point, next);
      else values.delete(point);
      this.data[point * stride + channel] = Math.min(255, next * 255);
    }
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.changes?.dispose();
    this.texture.dispose();
  }
}
