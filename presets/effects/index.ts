// 特效配方包含粒子外观、闪电、冲击波和动态点光源。
import { ParticlePool } from '@ningine/renderer-three';
import type { Quality } from '../lighting';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh,
  PointLight, RingGeometry, type Scene, ShaderMaterial, type PerspectiveCamera, Vector3,
} from 'three';

export enum ParticleKind { Glow = 0, Flame = 1, Smoke = 2, Spark = 3, Chip = 4, Snow = 5, Petal = 6, Leaf = 7, Rain = 8, Star = 9, Drop = 10 }

const FRAG = /* glsl */ `
  varying vec4 vC; varying vec2 vUv; varying float vType; varying float vLife; varying float vSeed;
  float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
  void main() {
    vec2 p = vUv - 0.5;
    float r = length(p) * 2.0;
    float a = 0.0;
    int t = int(vType + 0.5);
    if (t == 0) a = exp(-r * r * 3.5);
    else if (t == 1) {
      vec2 q = p * vec2(1.6, 1.0) + vec2(0.0, 0.18);
      float nn = n2(vec2(p.x * 5.0 + vSeed * 9.0, p.y * 3.0 - vLife * 6.0));
      q.x += (nn - 0.5) * 0.35 * (0.5 - p.y);
      float w = 1.0 - smoothstep(0.1, 0.45, length(q * vec2(1.0, 0.75)) + max(0.0, q.y) * 0.9);
      a = pow(w, 0.8) * smoothstep(0.2, 0.6, nn + w * 0.7);
    } else if (t == 2) {
      float nn = n2(p * 4.0 + vSeed * 7.0) * 0.5 + n2(p * 9.0 - vSeed * 3.0) * 0.25;
      a = (1.0 - smoothstep(0.25, 0.95, r + nn * 0.45 - 0.2));
    } else if (t == 3) a = exp(-p.x * p.x * 60.0) * (1.0 - smoothstep(0.2, 0.5, abs(p.y)));
    else if (t == 4) a = step(abs(p.x) + abs(p.y) * 0.8, 0.42);
    else if (t == 5) a = exp(-r * r * 6.0) + exp(-p.x * p.x * 300.0) * exp(-p.y * p.y * 20.0) * 0.5 + exp(-p.y * p.y * 300.0) * exp(-p.x * p.x * 20.0) * 0.5;
    else if (t == 6) { vec2 q = p * vec2(2.0, 1.2); a = 1.0 - smoothstep(0.38, 0.45, length(q) + step(0.0, q.y) * max(0.0, 0.08 - abs(q.x)) * 2.0); }
    else if (t == 7) { vec2 q = p * vec2(2.2, 1.1); a = (1.0 - smoothstep(0.38, 0.46, length(q))) * (0.7 + 0.3 * step(0.02, abs(q.x))); }
    else if (t == 8) a = exp(-p.x * p.x * 300.0) * (1.0 - smoothstep(0.3, 0.5, abs(p.y)));
    else if (t == 9) { float s = exp(-abs(p.x) * 30.0) * exp(-abs(p.y) * 4.0) + exp(-abs(p.y) * 30.0) * exp(-abs(p.x) * 4.0); a = s + exp(-r * r * 20.0); }
    else { a = (1.0 - smoothstep(0.35, 0.5, r)); }
    a *= vC.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vC.rgb * (t == 4 ? 1.0 : 1.0), a);
  }`;

interface Bolt { pts: Vector3[]; life: number; max: number; width: number; color: Color; from: Vector3; to: Vector3; jag: number; t: number }
interface Ring { mesh: Mesh; life: number; max: number; size: number }
interface LightReq { x: number; y: number; z: number; color: Color; intensity: number; distance: number }

export class ParticleEffects extends ParticlePool<ParticleKind> {
  private bolts: Bolt[] = [];
  private boltMesh: Mesh;
  private boltGeo: BufferGeometry;
  private rings: Ring[] = [];
  private ringPool: Mesh[] = [];
  private lights: PointLight[] = [];
  private requests: LightReq[] = [];
  private flashes: (LightReq & { life: number; max: number })[] = [];

  constructor(private scene: Scene, quality: Quality, private camera: PerspectiveCamera) {
    super(scene, quality === 'high' ? 5000 : quality === 'medium' ? 3000 : 1500,
      FRAG, t => Math.min(1, t * 8) * (1 - t * t), 11);
    this.boltGeo = new BufferGeometry();
    this.boltGeo.setAttribute('position', new BufferAttribute(new Float32Array(6 * 3 * 2000), 3).setUsage(DynamicDrawUsage));
    this.boltGeo.setAttribute('color', new BufferAttribute(new Float32Array(6 * 4 * 2000), 4).setUsage(DynamicDrawUsage));
    this.boltMesh = new Mesh(this.boltGeo, new ShaderMaterial({
      vertexShader: 'attribute vec4 color; varying vec4 vC; void main(){ vC = color; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec4 vC; void main(){ gl_FragColor = vC; }',
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    }));
    this.boltMesh.frustumCulled = false;
    this.boltMesh.renderOrder = 13;
    scene.add(this.boltMesh);
    const nLights = quality === 'low' ? 2 : 6;
    for (let i = 0; i < nLights; i++) {
      const l = new PointLight(0xffffff, 0, 8, 1.6);
      l.castShadow = false;
      scene.add(l);
      this.lights.push(l);
    }
  }

  ring(x: number, y: number, z: number, size: number, life: number, color: number): void {
    let mesh = this.ringPool.pop();
    if (!mesh) {
      mesh = new Mesh(new RingGeometry(0.82, 1, 48, 1), new ShaderMaterial({
        uniforms: { uA: { value: 1 }, uC: { value: new Color() } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uA; uniform vec3 uC; varying vec2 vUv; void main(){ gl_FragColor = vec4(uC, uA); }',
        transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = 10;
      this.scene.add(mesh);
    }
    mesh.visible = true;
    mesh.position.set(x, y, z);
    ((mesh.material as ShaderMaterial).uniforms.uC!.value as Color).setHex(color);
    this.rings.push({ mesh, life: 0, max: life, size });
  }

  flash(x: number, y: number, z: number, color: number, intensity: number, distance: number, life: number): void {
    this.flashes.push({ x, y, z, color: new Color(color), intensity, distance, life: 0, max: life });
  }

  /** 每帧的持续光源请求（火堆、熔岩、心核） */
  light(x: number, y: number, z: number, color: Color, intensity: number, distance: number): void {
    this.requests.push({ x, y, z, color, intensity, distance });
  }

  bolt(from: Vector3, to: Vector3, life = 0.22, width = 0.08, color = 0xbfe6ff): void {
    this.bolts.push({ pts: [], life: 0, max: life, width, color: new Color(color), from: from.clone(), to: to.clone(), jag: 0.35, t: -1 });
  }

  burst(type: ParticleKind, x: number, y: number, z: number, n: number, speed: number, life: number, size: number, color0: number, color1: number,
    additive: boolean, opts: { grav?: number; drag?: number; up?: number; spread?: number; alpha?: number; stretch?: number } = {}): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, e = (Math.random() - 0.2) * 1.5;
      const sp = speed * (0.4 + Math.random() * 0.8);
      const s = opts.spread ?? 0.2;
      this.spawn(type, x + (Math.random() - 0.5) * s, y + (Math.random() - 0.5) * s, z + (Math.random() - 0.5) * s,
        Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + (opts.up ?? 0), Math.sin(a) * Math.cos(e) * sp,
        life * (0.6 + Math.random() * 0.8), size, size * 0.4, color0, color1, opts.alpha ?? 1, additive,
        { grav: opts.grav ?? 0, drag: opts.drag ?? 1, stretch: opts.stretch });
    }
  }

  // ------------------------------------------------------------------ 每帧

  override update(dt: number): void {
    super.update(dt);
    this.updateBolts(dt);
    // 冲击波
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]!;
      r.life += dt;
      const t = r.life / r.max;
      if (t >= 1) { r.mesh.visible = false; this.ringPool.push(r.mesh); this.rings.splice(i, 1); continue; }
      const s = r.size * (0.2 + Math.sqrt(t) * 1.2);
      r.mesh.scale.set(s, s, s);
      (r.mesh.material as ShaderMaterial).uniforms.uA!.value = (1 - t) * 0.9;
    }
    // 光源：闪光优先，其次是持续光源
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]!;
      f.life += dt;
      if (f.life >= f.max) { this.flashes.splice(i, 1); continue; }
      const k = 1 - f.life / f.max;
      this.requests.push({ ...f, intensity: f.intensity * k * k });
    }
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

  private updateBolts(dt: number): void {
    const pos = this.boltGeo.getAttribute('position') as BufferAttribute;
    const col = this.boltGeo.getAttribute('color') as BufferAttribute;
    const P3 = pos.array as Float32Array, C4 = col.array as Float32Array;
    let v = 0;
    const cam = this.camera.position;
    const seg = new Vector3(), toCam = new Vector3(), side = new Vector3();
    const quad = (a: Vector3, b: Vector3, width: number, r: number, g: number, bl: number, al: number) => {
      if (v + 6 > P3.length / 3) return;
      seg.subVectors(b, a);
      toCam.subVectors(cam, a);
      side.crossVectors(seg, toCam).normalize().multiplyScalar(width);
      const corners = [[a, 1], [b, 1], [b, -1], [a, 1], [b, -1], [a, -1]] as const;
      for (const [p, s] of corners) {
        P3[v * 3] = p.x + side.x * s; P3[v * 3 + 1] = p.y + side.y * s; P3[v * 3 + 2] = p.z + side.z * s;
        C4[v * 4] = r; C4[v * 4 + 1] = g; C4[v * 4 + 2] = bl; C4[v * 4 + 3] = al;
        v++;
      }
    };
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]!;
      b.life += dt;
      if (b.life >= b.max) { this.bolts.splice(i, 1); continue; }
      b.t -= dt;
      if (b.t <= 0) {
        b.t = 0.045;
        const n = Math.max(4, Math.round(b.from.distanceTo(b.to) * 3));
        b.pts = [];
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          const p = b.from.clone().lerp(b.to, t);
          if (k > 0 && k < n) {
            const j = b.jag * Math.sin(t * Math.PI);
            p.x += (Math.random() - 0.5) * j; p.y += (Math.random() - 0.5) * j; p.z += (Math.random() - 0.5) * j;
          }
          b.pts.push(p);
        }
      }
      const fade = 1 - b.life / b.max;
      const flick = 0.6 + Math.random() * 0.4;
      for (let k = 0; k + 1 < b.pts.length; k++) {
        quad(b.pts[k]!, b.pts[k + 1]!, b.width * 3.5, b.color.r * 0.35, b.color.g * 0.45, b.color.b * 0.7, 0.35 * fade * flick);
        quad(b.pts[k]!, b.pts[k + 1]!, b.width, 1, 1, 1, fade * flick);
      }
    }
    this.boltGeo.setDrawRange(0, v);
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  override dispose(): void {
    super.dispose();
    this.boltMesh.removeFromParent();
    this.boltGeo.dispose();
    (this.boltMesh.material as ShaderMaterial).dispose();
    for (const r of [...this.rings.map(r => r.mesh), ...this.ringPool]) { r.removeFromParent(); r.geometry.dispose(); (r.material as ShaderMaterial).dispose(); }
    for (const l of this.lights) l.removeFromParent();
  }
}
