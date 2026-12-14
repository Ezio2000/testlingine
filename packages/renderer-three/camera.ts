import { type Box3, MathUtils, type PerspectiveCamera, Vector3 } from 'three';

/** 绕世界 Y 轴旋转，角度单位为弧度。修改 goal 后用 advance 插值，apply 更新相机。 */
export class OrbitCamera {
  readonly target = new Vector3();
  yaw = 0;
  readonly goal;
  readonly home;
  bounds = { minX: -Infinity, maxX: Infinity, minZ: -Infinity, maxZ: Infinity };
  minDist = 0;
  maxDist = Infinity;

  constructor(readonly camera: PerspectiveCamera, public pitch: number, public dist: number) {
    this.goal = { target: new Vector3(), yaw: 0, pitch, dist };
    this.home = { target: new Vector3(), yaw: 0, pitch, dist };
  }

  /** 以包围盒为初始构图。先计算视锥所需距离，再应用缩放，调用 apply 提交镜头。 */
  frame(box: Box3, yaw: number, pitch: number, coverage = 1, zoom = 1): void {
    const { min, max } = box;
    const c = box.getCenter(this.home.target);
    const back = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), back).normalize();
    const up = new Vector3().crossVectors(back, right);
    const tanV = Math.tan(MathUtils.degToRad(this.camera.fov / 2)) * coverage;
    const tanH = tanV * this.camera.aspect;
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const p = new Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).sub(c);
      const ar = p.dot(right), au = p.dot(up), ab = p.dot(back);
      dist = Math.max(dist, ab + Math.abs(ar) / tanH, ab + Math.abs(au) / tanV);
    }
    this.home.pitch = this.pitch = pitch;
    this.home.yaw = this.yaw = yaw;
    this.home.dist = this.dist = dist * zoom;
    this.target.copy(c);
    this.reset();
  }

  reset(): void {
    this.goal.target.copy(this.home.target);
    this.goal.yaw = this.home.yaw;
    this.goal.pitch = this.home.pitch;
    this.goal.dist = this.home.dist;
  }

  /** 拖动屏幕（像素）：手指下的地面点跟着手指走 */
  pan(dx: number, dy: number, viewportHeight: number): void {
    const scale = (2 * this.dist * Math.tan(MathUtils.degToRad(this.camera.fov / 2))) / viewportHeight;
    const k = 1 / Math.max(0.35, Math.sin(this.pitch));
    const s = Math.sin(this.goal.yaw), c = Math.cos(this.goal.yaw);
    // 地面上的屏幕右方 R = (c, 0, -s)，屏幕上方 F = (-s, 0, -c)
    this.goal.target.x += -c * dx * scale - s * dy * scale * k;
    this.goal.target.z += s * dx * scale - c * dy * scale * k;
    this.clamp();
  }

  zoom(factor: number): void {
    this.goal.dist = MathUtils.clamp(this.goal.dist * factor, this.minDist, this.maxDist);
  }

  rotate(delta: number): void {
    this.goal.yaw += delta;
  }

  focus(x: number, z: number): void {
    this.goal.target.x = x;
    this.goal.target.z = z;
    this.clamp();
  }

  protected clamp(): void {
    const b = this.bounds;
    this.goal.target.x = MathUtils.clamp(this.goal.target.x, b.minX, b.maxX);
    this.goal.target.z = MathUtils.clamp(this.goal.target.z, b.minZ, b.maxZ);
  }

  advance(k = 1): void {
    this.target.lerp(this.goal.target, k);
    this.yaw += (this.goal.yaw - this.yaw) * k;
    this.pitch += (this.goal.pitch - this.pitch) * k;
    this.dist += (this.goal.dist - this.dist) * k;
  }

  apply(jx = 0, jy = 0, jz = 0): void {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const t = this.target;
    this.camera.position.set(
      t.x + Math.sin(this.yaw) * cp * this.dist + jx,
      t.y + sp * this.dist + jy,
      t.z + Math.cos(this.yaw) * cp * this.dist + jz,
    );
    this.camera.lookAt(t.x + jx * 0.5, t.y + jy * 0.5, t.z + jz * 0.5);
    this.camera.updateMatrixWorld();
  }

  /** 画布上的相对坐标（0..1）→ 世界射线 */
  ray(u: number, v: number, origin: Vector3, dir: Vector3): void {
    origin.set(u * 2 - 1, 1 - v * 2, -1).unproject(this.camera);
    dir.set(u * 2 - 1, 1 - v * 2, 1).unproject(this.camera).sub(origin).normalize();
  }
}
