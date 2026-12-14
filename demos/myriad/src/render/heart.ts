// 心核与裂隙的外观。
import { field, type Clock } from './field';
import { scenery } from './shapes';
import { disposeOwned, geometry } from '@ningine/renderer-three';
import {
  AdditiveBlending, CircleGeometry, Color, Group, IcosahedronGeometry, Mesh,
  MeshStandardMaterial, type Scene,
} from 'three';
import type { Scenery } from '../picture';

export class HeartView {
  readonly group = new Group();
  private readonly parts = geometry.assembleMeshes(scenery.heart);
  private hurt = 0;
  hp = 1;

  constructor(scene: Scene, level: Scenery, color: string) {
    const { x, y, z } = level.heart;
    this.group.position.set(x, y, z);
    this.parts.gem.material.color.set(color).multiplyScalar(0.4);
    for (const mesh of [this.parts.tier4, this.parts.gem, this.parts.ring0]) mesh.material.emissive.set(color);
    this.group.add(...Object.values(this.parts));
    scene.add(this.group);
  }

  hit(): void { this.hurt = 1; }

  update(time: number, dt: number): void {
    const { gem, ring0, ring1 } = this.parts;
    this.hurt = Math.max(0, this.hurt - dt * 2.5);
    gem.position.y = 1.35 + Math.sin(time * 1.6) * 0.08;
    gem.rotation.y = time * 0.7;
    ring0.rotation.set(Math.PI / 2 + Math.sin(time * 0.8) * 0.4, time * 0.9, 0);
    ring1.rotation.set(Math.PI / 2 + Math.cos(time * 0.6) * 0.5, -time * 0.7, 0.3);
    ring0.position.y = ring1.position.y = gem.position.y;
    const k = 0.35 + 0.65 * this.hp;
    gem.material.emissiveIntensity = (0.9 + Math.sin(time * 3) * 0.2) * k + this.hurt * 3;
    gem.material.emissive.setRGB(0.4 + this.hurt * 0.6, 0.95 - this.hurt * 0.6, 0.85 - this.hurt * 0.6);
  }

  dispose(): void { disposeOwned(this.group); }
}

export class RiftsView {
  readonly group = new Group();
  private stones: Mesh[] = [];

  constructor(scene: Scene, level: Scenery, clock: Clock) {
    const rockMat = new MeshStandardMaterial({ color: '#2a2034', emissive: new Color('#7a2aff'), emissiveIntensity: 0.6, roughness: 0.5, flatShading: true });
    for (const r of level.rifts) {
      const material = field('RIFT', clock, {}, { blending: AdditiveBlending });
      const disc = new Mesh(new CircleGeometry(r.air ? 1.3 : 1.05, 48), material);
      disc.position.set(r.x, r.y + (r.air ? 0 : -0.45), r.z);
      if (!r.air) disc.rotation.x = -Math.PI / 2; else disc.rotation.y = Math.PI / 4;
      disc.renderOrder = 9;
      this.group.add(disc);
      for (let i = 0; i < 5; i++) {
        const s = new Mesh(new IcosahedronGeometry(0.16 + (i % 3) * 0.05, 0), rockMat);
        s.userData = { r, i, base: r.y + (r.air ? 0 : 0.1) };
        s.castShadow = true;
        this.stones.push(s);
        this.group.add(s);
      }
    }
    scene.add(this.group);
  }

  update(time: number): void {
    for (const s of this.stones) {
      const { r, i, base } = s.userData as { r: { x: number; z: number; air: boolean }; i: number; base: number };
      const a = time * (0.6 + i * 0.07) + i * 1.257;
      const rad = r.air ? 1.6 : 1.25;
      s.position.set(r.x + Math.cos(a) * rad, base + 0.4 + Math.sin(time * 1.3 + i) * 0.2, r.z + Math.sin(a) * rad);
      s.rotation.set(time * 0.7 + i, time * 0.5, 0);
    }
  }

  dispose(): void { disposeOwned(this.group); }
}
