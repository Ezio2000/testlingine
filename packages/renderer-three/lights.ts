import { type Color, PointLight, type Scene } from 'three';

interface LightReq { x: number; y: number; z: number; color: Color; intensity: number; distance: number }

/** 固定数量的动态光源。按强度保留每帧最亮的请求，其余灯熄灭。 */
export class PointLights {
  private readonly lights: PointLight[] = [];
  private readonly requests: LightReq[] = [];

  constructor(scene: Scene, capacity: number, decay = 2) {
    if (!Number.isSafeInteger(capacity) || capacity <= 0) throw new RangeError('光源数量无效');
    for (let i = 0; i < capacity; i++) {
      const l = new PointLight(0xffffff, 0, 0, decay);
      scene.add(l);
      this.lights.push(l);
    }
  }

  add(x: number, y: number, z: number, color: Color, intensity: number, distance: number): void {
    this.requests.push({ x, y, z, color, intensity, distance });
  }

  finish(): void {
    this.requests.sort((a, b) => b.intensity - a.intensity);
    this.lights.forEach((l, i) => {
      const r = this.requests[i];
      if (!r) { l.intensity = 0; return; }
      l.position.set(r.x, r.y, r.z);
      l.color.copy(r.color);
      l.intensity = r.intensity;
      l.distance = r.distance;
    });
    this.requests.length = 0;
  }

  dispose(): void {
    for (const light of this.lights) { light.removeFromParent(); light.dispose(); }
    this.requests.length = this.lights.length = 0;
  }
}
