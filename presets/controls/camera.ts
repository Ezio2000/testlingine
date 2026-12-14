// 俯视地图的相机范围、阻尼、震屏与观战跟随。
import { MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import { OrbitCamera } from '@ningine/renderer-three';

export class CameraRig extends OrbitCamera {
  private shakeAmp = 0;
  private shakeTime = 0;
  private home = { target: new Vector3(), yaw: 0, dist: 30 };

  constructor(camera: PerspectiveCamera) {
    super(camera, 0.95, 30);
    this.minDist = 6;
    this.maxDist = 60;
  }

  /** 让整张地图正好出现在画面里 */
  fit(width: number, depth: number, minY: number, maxY: number, yaw: number, pitch: number, zoom = 1): void {
    this.pitch = pitch;
    const center = new Vector3(width / 2, (minY + maxY) / 2, depth / 2);
    this.bounds = { minX: -2, maxX: width + 2, minZ: -2, maxZ: depth + 2 };
    const dist = this.fitDistance(width, depth, minY, maxY, yaw, pitch, center, 0.94) * zoom;
    this.home = { target: center.clone(), yaw, dist };
    this.reset();
    this.target.copy(center);
    this.yaw = yaw;
    this.dist = dist;
    this.minDist = Math.max(5, dist * 0.32);
    this.maxDist = dist * 1.35;
    this.renderPose();
  }

  reset(): void {
    this.goal.target.copy(this.home.target);
    this.goal.yaw = this.home.yaw;
    this.goal.dist = this.home.dist;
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

  update(dt: number): void {
    this.advance(1 - Math.exp(-dt * 9));
    this.shakeTime += dt;
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 1.8);
    this.renderPose();
  }

  private renderPose(): void {
    const s = this.shakeAmp * this.shakeAmp * 0.35;
    const jx = s * (Math.sin(this.shakeTime * 47.0) + Math.sin(this.shakeTime * 31.0) * 0.5);
    const jy = s * (Math.sin(this.shakeTime * 53.0 + 1.3) * 0.8);
    const jz = s * (Math.sin(this.shakeTime * 41.0 + 2.1) + Math.sin(this.shakeTime * 29.0) * 0.5);
    this.camera.near = Math.max(0.3, this.dist * 0.2);
    this.camera.far = this.dist * 4 + 120;
    this.camera.updateProjectionMatrix();
    this.apply(jx, jy, jz);
  }
}
