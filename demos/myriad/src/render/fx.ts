// 特效：粒子（火焰、烟、火星、碎屑、雪、花瓣、落叶、雨、星光、水滴）、闪电、冲击波环、动态点光源。
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, NormalBlending, PlaneGeometry, PointLight, RingGeometry, type Scene, ShaderMaterial,
  type PerspectiveCamera, Vector3,
} from 'three';

export const enum P { Glow = 0, Flame = 1, Smoke = 2, Spark = 3, Chip = 4, Snow = 5, Petal = 6, Leaf = 7, Rain = 8, Star = 9, Drop = 10 }

const VERT = /* glsl */ `
  attribute vec4 aP; attribute vec4 aC; attribute vec4 aD; attribute vec3 aV;
  varying vec4 vC; varying vec2 vUv; varying float vType; varying float vLife; varying float vSeed;
  void main() {
    vec4 mv = viewMatrix * vec4(aP.xyz, 1.0);
    float size = aP.w;
    vec2 corner = position.xy;
    float rot = aD.y;
    float stretch = aD.z;
    vec2 off;
    if (stretch > 0.0) {
      vec3 vv = (viewMatrix * vec4(aV, 0.0)).xyz;
      vec2 dir = length(vv.xy) > 1e-4 ? normalize(vv.xy) : vec2(0.0, 1.0);
      vec2 side = vec2(-dir.y, dir.x);
      float len = size * (1.0 + stretch * length(aV));
      off = side * corner.x * size + dir * corner.y * len;
    } else {
      float c = cos(rot), s = sin(rot);
      off = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
    }
    mv.xy += off;
    gl_Position = projectionMatrix * mv;
    vC = aC; vUv = position.xy + 0.5; vType = aD.x; vLife = aD.w; vSeed = fract(aP.x * 13.1 + aP.z * 7.3);
  }`;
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

class Layer {
  mesh: Mesh;
  aP: InstancedBufferAttribute; aC: InstancedBufferAttribute; aD: InstancedBufferAttribute; aV: InstancedBufferAttribute;
  n = 0;
  constructor(scene: Scene, readonly cap: number, additive: boolean) {
    const g = new InstancedBufferGeometry();
    const q = new PlaneGeometry(1, 1);
    g.index = q.index;
    g.setAttribute('position', q.getAttribute('position'));
    const mk = (s: number) => { const a = new InstancedBufferAttribute(new Float32Array(cap * s), s); a.setUsage(DynamicDrawUsage); return a; };
    this.aP = mk(4); this.aC = mk(4); this.aD = mk(4); this.aV = mk(3);
    g.setAttribute('aP', this.aP); g.setAttribute('aC', this.aC); g.setAttribute('aD', this.aD); g.setAttribute('aV', this.aV);
    g.instanceCount = 0;
    const m = new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending, side: DoubleSide,
    });
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 12 : 11;
    scene.add(this.mesh);
  }
  flush(): void {
    const g = this.mesh.geometry as InstancedBufferGeometry;
    g.instanceCount = this.n;
    for (const a of [this.aP, this.aC, this.aD, this.aV]) { a.needsUpdate = true; a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); }
    this.n = 0;
  }
}

interface Bolt { pts: Vector3[]; life: number; max: number; width: number; color: Color; from: Vector3; to: Vector3; jag: number; t: number }
interface Ring { mesh: Mesh; life: number; max: number; size: number }
interface LightReq { x: number; y: number; z: number; color: Color; intensity: number; distance: number }

export class Fx {
  // 粒子数据（结构化数组）
  private cap: number;
  private n = 0;
  private px: Float32Array; private py: Float32Array; private pz: Float32Array;
  private vx: Float32Array; private vy: Float32Array; private vz: Float32Array;
  private life: Float32Array; private max: Float32Array;
  private s0: Float32Array; private s1: Float32Array;
  private c0: Float32Array; private c1: Float32Array;
  private a0: Float32Array; private type: Uint8Array; private add: Uint8Array;
  private rot: Float32Array; private spin: Float32Array; private grav: Float32Array; private drag: Float32Array; private stretch: Float32Array;
  private additive: Layer;
  private alpha: Layer;
  private bolts: Bolt[] = [];
  private boltMesh: Mesh;
  private boltGeo: BufferGeometry;
  private rings: Ring[] = [];
  private ringPool: Mesh[] = [];
  private lights: PointLight[] = [];
  private requests: LightReq[] = [];
  private flashes: (LightReq & { life: number; max: number })[] = [];
  private tmp = new Color();
  private tmp2 = new Color();

  constructor(private scene: Scene, quality: 'low' | 'medium' | 'high', private camera: PerspectiveCamera) {
    this.cap = quality === 'high' ? 5000 : quality === 'medium' ? 3000 : 1500;
    const f = (k = 1) => new Float32Array(this.cap * k);
    this.px = f(); this.py = f(); this.pz = f(); this.vx = f(); this.vy = f(); this.vz = f();
    this.life = f(); this.max = f(); this.s0 = f(); this.s1 = f(); this.c0 = f(3); this.c1 = f(3); this.a0 = f();
    this.type = new Uint8Array(this.cap); this.add = new Uint8Array(this.cap);
    this.rot = f(); this.spin = f(); this.grav = f(); this.drag = f(); this.stretch = f();
    this.additive = new Layer(scene, this.cap, true);
    this.alpha = new Layer(scene, this.cap, false);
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

  get count() { return this.n; }

  /** 发射一个粒子 */
  spawn(type: P, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size0: number, size1: number,
    color0: number, color1: number, alpha: number, additive: boolean, opts: { grav?: number; drag?: number; spin?: number; stretch?: number } = {}): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z; this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.life[i] = 0; this.max[i] = life; this.s0[i] = size0; this.s1[i] = size1;
    this.tmp.setHex(color0); this.c0[i * 3] = this.tmp.r; this.c0[i * 3 + 1] = this.tmp.g; this.c0[i * 3 + 2] = this.tmp.b;
    this.tmp.setHex(color1); this.c1[i * 3] = this.tmp.r; this.c1[i * 3 + 1] = this.tmp.g; this.c1[i * 3 + 2] = this.tmp.b;
    this.a0[i] = alpha; this.type[i] = type; this.add[i] = additive ? 1 : 0;
    this.rot[i] = Math.random() * 6.28; this.spin[i] = opts.spin ?? (Math.random() - 0.5) * 2;
    this.grav[i] = opts.grav ?? 0; this.drag[i] = opts.drag ?? 0.5; this.stretch[i] = opts.stretch ?? 0;
  }

  // ------------------------------------------------------------------ 组合特效

  fire(x: number, y: number, z: number, scale: number, dt: number, spread = 0.4): void {
    const rate = 13 * scale;
    let k = rate * dt;
    while (k > 0) {
      if (Math.random() < k) {
        const ox = (Math.random() - 0.5) * spread, oz = (Math.random() - 0.5) * spread;
        const s = (0.3 + Math.random() * 0.38) * Math.sqrt(scale);
        this.spawn(P.Flame, x + ox, y, z + oz, ox * 0.4, 1.3 + Math.random() * 1.3, oz * 0.4, 0.42 + Math.random() * 0.3, s, s * 0.35,
          0xffc860, 0xd02808, 0.85, true, { drag: 1.2, stretch: 0.35 });
        if (Math.random() < 0.25) this.spawn(P.Glow, x + ox, y + 0.2, z + oz, (Math.random() - 0.5) * 0.8, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 0.8,
          0.9 + Math.random() * 0.9, 0.05, 0.02, 0xffa040, 0xff4010, 1, true, { drag: 0.3, grav: -0.2 });
        if (Math.random() < 0.12) this.spawn(P.Smoke, x + ox, y + 0.5, z + oz, ox * 0.3, 0.7 + Math.random() * 0.5, oz * 0.3, 2.2 + Math.random(), 0.3 * Math.sqrt(scale), 1.1 * Math.sqrt(scale),
          0x2a2624, 0x5a5654, 0.22, false, { drag: 0.6 });
      }
      k -= 1;
    }
  }

  explosion(x: number, y: number, z: number, radius: number, big: boolean): void {
    const n = big ? 110 : 64;
    // 火球：从中心翻滚膨胀的一团火
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.3, sp = (1.5 + Math.random() * 4.5) * (big ? 1.5 : 1);
      const dx = Math.cos(a) * Math.cos(e), dy = Math.sin(e) + 0.45, dz = Math.sin(a) * Math.cos(e);
      const s = radius * (0.3 + Math.random() * 0.35);
      this.spawn(P.Flame, x + dx * 0.3, y + 0.3, z + dz * 0.3, dx * sp, dy * sp + 1, dz * sp, 0.55 + Math.random() * 0.55, s, s * 0.45,
        0xfff2b0, 0xe8300a, 1, true, { drag: 2.6, grav: -1.5, stretch: 0.1 });
    }
    // 翻滚上升的黑烟柱
    for (let i = 0; i < n * 0.7; i++) {
      const a = Math.random() * 6.28, sp = 0.6 + Math.random() * 2.4;
      const s = radius * (0.25 + Math.random() * 0.25);
      this.spawn(P.Smoke, x + Math.cos(a) * 0.5, y + 0.4 + Math.random() * 0.6, z + Math.sin(a) * 0.5, Math.cos(a) * sp, 1.6 + Math.random() * 2.8, Math.sin(a) * sp,
        3 + Math.random() * 2.5, s, s * 3.2, 0x1e1a18, 0x585250, 0.62, false, { drag: 1.1 });
    }
    // 火星与余烬
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.4, sp = 6 + Math.random() * 12;
      this.spawn(P.Spark, x, y + 0.3, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 3, Math.sin(a) * Math.cos(e) * sp,
        0.5 + Math.random() * 0.8, 0.06, 0.02, 0xffe8a0, 0xff6010, 1, true, { grav: 9, drag: 0.5, stretch: 0.09 });
    }
    for (let i = 0; i < n * 0.4; i++) {
      this.spawn(P.Glow, x + (Math.random() - 0.5) * radius, y + 0.5, z + (Math.random() - 0.5) * radius, (Math.random() - 0.5) * 2, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 2,
        2 + Math.random() * 2, 0.07, 0.03, 0xffa040, 0xff3010, 1, true, { drag: 0.3, grav: -0.3 });
    }
    for (let i = 0; i < n * 0.5; i++) {
      const a = Math.random() * 6.28, sp = 3 + Math.random() * 7;
      this.spawn(P.Chip, x, y + 0.3, z, Math.cos(a) * sp, 4 + Math.random() * 7, Math.sin(a) * sp, 1.2 + Math.random(), 0.13, 0.1,
        0x2a2018, 0x1a1410, 1, false, { grav: 14, drag: 0.4, spin: 10 });
    }
    this.spawn(P.Glow, x, y + 0.6, z, 0, 0.5, 0, 0.45, radius * 1.6, radius * 2.8, 0xfff0b0, 0xff6020, 1, true);
    this.ring(x, y + 0.05, z, radius * 1.7, 0.7, 0xffc070);
    this.flash(x, y + 1.2, z, big ? 0xffa040 : 0xff9a40, big ? 90 : 45, radius * 5, big ? 1.0 : 0.6);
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

  burst(type: P, x: number, y: number, z: number, n: number, speed: number, life: number, size: number, color0: number, color1: number,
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

  update(dt: number): void {
    // 粒子
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      const l = this.life[i]! + dt;
      if (l >= this.max[i]!) continue;
      const d = Math.max(0, 1 - this.drag[i]! * dt);
      const vx = this.vx[i]! * d, vy = (this.vy[i]! - this.grav[i]! * dt) * d, vz = this.vz[i]! * d;
      if (w !== i) this.move(i, w);
      this.vx[w] = vx; this.vy[w] = vy; this.vz[w] = vz;
      this.px[w] = this.px[w]! + vx * dt; this.py[w] = this.py[w]! + vy * dt; this.pz[w] = this.pz[w]! + vz * dt;
      this.life[w] = l;
      this.rot[w] = this.rot[w]! + this.spin[w]! * dt;
      w++;
    }
    this.n = w;
    for (let i = 0; i < this.n; i++) {
      const layer = this.add[i] ? this.additive : this.alpha;
      const k = layer.n++;
      const t = this.life[i]! / this.max[i]!;
      const env = Math.min(1, t * 8) * (1 - t * t);
      const size = this.s0[i]! + (this.s1[i]! - this.s0[i]!) * t;
      const P4 = layer.aP.array as Float32Array, C = layer.aC.array as Float32Array, D = layer.aD.array as Float32Array, V = layer.aV.array as Float32Array;
      P4[k * 4] = this.px[i]!; P4[k * 4 + 1] = this.py[i]!; P4[k * 4 + 2] = this.pz[i]!; P4[k * 4 + 3] = size;
      C[k * 4] = this.c0[i * 3]! + (this.c1[i * 3]! - this.c0[i * 3]!) * t;
      C[k * 4 + 1] = this.c0[i * 3 + 1]! + (this.c1[i * 3 + 1]! - this.c0[i * 3 + 1]!) * t;
      C[k * 4 + 2] = this.c0[i * 3 + 2]! + (this.c1[i * 3 + 2]! - this.c0[i * 3 + 2]!) * t;
      C[k * 4 + 3] = this.a0[i]! * env;
      D[k * 4] = this.type[i]!; D[k * 4 + 1] = this.rot[i]!; D[k * 4 + 2] = this.stretch[i]!; D[k * 4 + 3] = t;
      V[k * 3] = this.vx[i]!; V[k * 3 + 1] = this.vy[i]!; V[k * 3 + 2] = this.vz[i]!;
    }
    this.additive.flush();
    this.alpha.flush();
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

  private move(from: number, to: number): void {
    this.px[to] = this.px[from]!; this.py[to] = this.py[from]!; this.pz[to] = this.pz[from]!;
    this.max[to] = this.max[from]!; this.s0[to] = this.s0[from]!; this.s1[to] = this.s1[from]!;
    for (let k = 0; k < 3; k++) { this.c0[to * 3 + k] = this.c0[from * 3 + k]!; this.c1[to * 3 + k] = this.c1[from * 3 + k]!; }
    this.a0[to] = this.a0[from]!; this.type[to] = this.type[from]!; this.add[to] = this.add[from]!;
    this.rot[to] = this.rot[from]!; this.spin[to] = this.spin[from]!; this.grav[to] = this.grav[from]!; this.drag[to] = this.drag[from]!; this.stretch[to] = this.stretch[from]!;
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

  dispose(): void {
    for (const m of [this.additive.mesh, this.alpha.mesh, this.boltMesh]) { m.removeFromParent(); m.geometry.dispose(); (m.material as ShaderMaterial).dispose(); }
    for (const r of [...this.rings.map(r => r.mesh), ...this.ringPool]) { r.removeFromParent(); r.geometry.dispose(); }
    for (const l of this.lights) l.removeFromParent();
    void this.tmp2;
  }
}
