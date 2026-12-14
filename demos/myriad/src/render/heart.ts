// 心核与裂隙的外观。
import { disposeOwned } from '@ningine/renderer-three';
import {
  AdditiveBlending, CircleGeometry, Color, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, Mesh,
  MeshStandardMaterial, OctahedronGeometry, type Scene, ShaderMaterial, TorusGeometry,
} from 'three';
import type { Scenery } from '../picture';

export class HeartView {
  readonly group = new Group();
  private gem: Mesh;
  private rings: Mesh[] = [];
  private gemMat: MeshStandardMaterial;
  private hurt = 0;
  hp = 1;

  constructor(scene: Scene, readonly level: Scenery, color: string) {
    const h = level.heart;
    this.group.position.set(h.x, h.y, h.z);
    const stone = new MeshStandardMaterial({ color: '#e8e2d6', roughness: 0.45, metalness: 0.05 });
    const dark = new MeshStandardMaterial({ color: '#4a4652', roughness: 0.6, metalness: 0.3 });
    const glowMat = new MeshStandardMaterial({ color: '#000000', emissive: new Color(color), emissiveIntensity: 2.2 });
    const tiers: [number, number, number, MeshStandardMaterial][] = [[0.72, 0.14, 0.07, stone], [0.6, 0.12, 0.21, dark], [0.52, 0.22, 0.38, stone], [0.62, 0.08, 0.53, stone], [0.5, 0.05, 0.6, glowMat]];
    for (const [r, hgt, y, m] of tiers) {
      const c = new Mesh(new CylinderGeometry(r, r * 1.04, hgt, 8), m);
      c.position.y = y;
      c.castShadow = true; c.receiveShadow = true;
      this.group.add(c);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const p = new Mesh(new OctahedronGeometry(0.12, 0), glowMat);
      p.position.set(Math.cos(a) * 0.56, 0.72, Math.sin(a) * 0.56);
      p.scale.set(1, 2.2, 1);
      this.group.add(p);
    }
    this.gemMat = new MeshStandardMaterial({ color: new Color(color).multiplyScalar(0.4), emissive: new Color(color), emissiveIntensity: 2.4, roughness: 0.08, metalness: 0.2, flatShading: true });
    this.gem = new Mesh(new OctahedronGeometry(0.42, 0), this.gemMat);
    this.gem.scale.set(1, 1.45, 1);
    this.gem.position.y = 1.35;
    this.gem.castShadow = true;
    this.group.add(this.gem);
    const ringMat = new MeshStandardMaterial({ color: '#d8c08a', emissive: new Color(color), emissiveIntensity: 0.6, metalness: 0.9, roughness: 0.25 });
    for (let i = 0; i < 2; i++) {
      const r = new Mesh(new TorusGeometry(0.72 + i * 0.16, 0.025, 6, 48), ringMat);
      r.position.y = 1.35;
      this.rings.push(r);
      this.group.add(r);
    }
    scene.add(this.group);
  }

  hit(): void { this.hurt = 1; }

  update(time: number, dt: number): void {
    this.hurt = Math.max(0, this.hurt - dt * 2.5);
    this.gem.position.y = 1.35 + Math.sin(time * 1.6) * 0.08;
    this.gem.rotation.y = time * 0.7;
    this.rings[0]!.rotation.set(Math.PI / 2 + Math.sin(time * 0.8) * 0.4, time * 0.9, 0);
    this.rings[1]!.rotation.set(Math.PI / 2 + Math.cos(time * 0.6) * 0.5, -time * 0.7, 0.3);
    for (const r of this.rings) r.position.y = this.gem.position.y;
    const k = 0.35 + 0.65 * this.hp;
    this.gemMat.emissiveIntensity = (0.9 + Math.sin(time * 3) * 0.2) * k + this.hurt * 3;
    this.gemMat.emissive.setRGB(0.4 + this.hurt * 0.6, 0.95 - this.hurt * 0.6, 0.85 - this.hurt * 0.6);
  }

  dispose(): void { disposeOwned(this.group); }
}

const RIFT_FRAG = /* glsl */ `
  uniform float uTime; varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float a = atan(p.y, p.x);
    float sw = sin(a * 3.0 + r * 9.0 - uTime * 4.0) * 0.5 + 0.5;
    float core = smoothstep(1.0, 0.0, r);
    vec3 c = mix(vec3(0.55, 0.15, 0.9), vec3(1.0, 0.45, 0.85), sw) * (0.4 + sw * 0.8);
    c = mix(c, vec3(0.02, 0.0, 0.05), smoothstep(0.45, 0.0, r));
    float alpha = core * (0.35 + sw * 0.65) * smoothstep(1.0, 0.75, r);
    gl_FragColor = vec4(c * 1.6, alpha);
  }`;

export class RiftsView {
  readonly group = new Group();
  private mats: ShaderMaterial[] = [];
  private stones: Mesh[] = [];

  constructor(scene: Scene, level: Scenery) {
    const rockMat = new MeshStandardMaterial({ color: '#2a2034', emissive: new Color('#7a2aff'), emissiveIntensity: 0.6, roughness: 0.5, flatShading: true });
    for (const r of level.rifts) {
      const m = new ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: RIFT_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      });
      this.mats.push(m);
      const disc = new Mesh(new CircleGeometry(r.air ? 1.3 : 1.05, 48), m);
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
    for (const m of this.mats) m.uniforms.uTime!.value = time;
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
