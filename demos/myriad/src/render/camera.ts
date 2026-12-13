// 2.5D 俯视相机：固定俯角，可平移、缩放、绕竖轴旋转；带阻尼与震屏。
import { MathUtils, type PerspectiveCamera, Vector3 } from 'three';

export class CameraRig {
  readonly target = new Vector3();
  yaw = 0;
  pitch = 0.95;
  dist = 30;
  private goal = { target: new Vector3(), yaw: 0, dist: 30 };
  private bounds = { minX: 0, maxX: 1, minZ: 0, maxZ: 1, y: 0 };
  minDist = 6;
  maxDist = 60;
  private shakeAmp = 0;
  private shakeTime = 0;
  private home = { target: new Vector3(), yaw: 0, dist: 30 };

  constructor(readonly camera: PerspectiveCamera) {}

  /** 让整张地图正好出现在画面里 */
  fit(width: number, depth: number, minY: number, maxY: number, yaw: number, pitch: number, zoom = 1): void {
    this.pitch = pitch;
    const center = new Vector3(width / 2, (minY + maxY) / 2, depth / 2);
    this.bounds = { minX: -2, maxX: width + 2, minZ: -2, maxZ: depth + 2, y: center.y };
    const dist = this.fitDistance(width, depth, minY, maxY, yaw, pitch, center) * zoom;
    this.home = { target: center.clone(), yaw, dist };
    this.goal.target.copy(center);
    this.goal.yaw = yaw;
    this.goal.dist = dist;
    this.target.copy(center);
    this.yaw = yaw;
    this.dist = dist;
    this.minDist = Math.max(5, dist * 0.32);
    this.maxDist = dist * 1.35;
    this.apply();
  }

  private fitDistance(w: number, d: number, minY: number, maxY: number, yaw: number, pitch: number, c: Vector3): number {
    const back = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), back).normalize();
    const up = new Vector3().crossVectors(back, right);
    const tanV = Math.tan(MathUtils.degToRad(this.camera.fov / 2)) * 0.94;
    const tanH = tanV * this.camera.aspect;
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const p = new Vector3(i & 1 ? w : 0, i & 2 ? maxY : minY, i & 4 ? d : 0).sub(c);
      const ar = p.dot(right), au = p.dot(up), ab = p.dot(back);
      dist = Math.max(dist, ab + Math.abs(ar) / tanH, ab + Math.abs(au) / tanV);
    }
    return dist;
  }

  reset(): void {
    this.goal.target.copy(this.home.target);
    this.goal.yaw = this.home.yaw;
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

  shake(amount: number): void {
    this.shakeAmp = Math.min(1.2, this.shakeAmp + amount);
  }

  /**
   * 观战镜头：玩家没有动镜头时，缓缓移向战斗最激烈的地方并略微推近；
   * weight 是这次“想要靠近”的程度（0 = 回到全景）。
   */
  drift(dt: number, x: number, z: number, weight: number): void {
    const k = 1 - Math.exp(-dt * 0.6);
    const w = MathUtils.clamp(weight, 0, 1) * 0.55;
    const tx = this.home.target.x + (x - this.home.target.x) * w, tz = this.home.target.z + (z - this.home.target.z) * w;
    this.goal.target.x += (tx - this.goal.target.x) * k;
    this.goal.target.z += (tz - this.goal.target.z) * k;
    this.goal.dist += (this.home.dist * (1 - w * 0.45) - this.goal.dist) * k;
    this.clamp();
  }

  focus(x: number, z: number): void {
    this.goal.target.x = x;
    this.goal.target.z = z;
    this.clamp();
  }

  private clamp(): void {
    const b = this.bounds;
    this.goal.target.x = MathUtils.clamp(this.goal.target.x, b.minX, b.maxX);
    this.goal.target.z = MathUtils.clamp(this.goal.target.z, b.minZ, b.maxZ);
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 9);
    this.target.lerp(this.goal.target, k);
    this.yaw += (this.goal.yaw - this.yaw) * k;
    this.dist += (this.goal.dist - this.dist) * k;
    this.shakeTime += dt;
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 1.8);
    this.apply();
  }

  private apply(): void {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const t = this.target;
    const s = this.shakeAmp * this.shakeAmp * 0.35;
    const jx = s * (Math.sin(this.shakeTime * 47.0) + Math.sin(this.shakeTime * 31.0) * 0.5);
    const jy = s * (Math.sin(this.shakeTime * 53.0 + 1.3) * 0.8);
    const jz = s * (Math.sin(this.shakeTime * 41.0 + 2.1) + Math.sin(this.shakeTime * 29.0) * 0.5);
    this.camera.position.set(
      t.x + Math.sin(this.yaw) * cp * this.dist + jx,
      t.y + sp * this.dist + jy,
      t.z + Math.cos(this.yaw) * cp * this.dist + jz,
    );
    this.camera.lookAt(t.x + jx * 0.5, t.y + jy * 0.5, t.z + jz * 0.5);
    this.camera.near = Math.max(0.3, this.dist * 0.2);
    this.camera.far = this.dist * 4 + 120;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  /** 画布上的相对坐标（0..1）→ 世界射线 */
  ray(u: number, v: number, origin: Vector3, dir: Vector3): void {
    origin.set(u * 2 - 1, 1 - v * 2, -1).unproject(this.camera);
    dir.set(u * 2 - 1, 1 - v * 2, 1).unproject(this.camera).sub(origin).normalize();
  }
}
