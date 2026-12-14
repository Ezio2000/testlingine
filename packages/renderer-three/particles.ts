import {
  AdditiveBlending, Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, NormalBlending, PlaneGeometry, type Scene, ShaderMaterial,
} from 'three';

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
class Layer {
  mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  aP: InstancedBufferAttribute; aC: InstancedBufferAttribute; aD: InstancedBufferAttribute; aV: InstancedBufferAttribute;
  n = 0;
  constructor(scene: Scene, cap: number, additive: boolean, fragmentShader: string, order: number) {
    const g = new InstancedBufferGeometry();
    const q = new PlaneGeometry(1, 1);
    g.index = q.index;
    g.setAttribute('position', q.getAttribute('position'));
    const mk = (s: number) => { const a = new InstancedBufferAttribute(new Float32Array(cap * s), s); a.setUsage(DynamicDrawUsage); return a; };
    this.aP = mk(4); this.aC = mk(4); this.aD = mk(4); this.aV = mk(3);
    g.setAttribute('aP', this.aP); g.setAttribute('aC', this.aC); g.setAttribute('aD', this.aD); g.setAttribute('aV', this.aV);
    g.instanceCount = 0;
    const m = new ShaderMaterial({
      vertexShader: VERT, fragmentShader, transparent: true, depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending, side: DoubleSide,
    });
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    scene.add(this.mesh);
  }
  flush(): void {
    const g = this.mesh.geometry;
    g.instanceCount = this.n;
    for (const a of [this.aP, this.aC, this.aD, this.aV]) { a.needsUpdate = true; a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); }
    this.n = 0;
  }
}

/** 实例化粒子。片元着色器自行解释类型编号，透明度曲线接收归一化寿命。 */
export class ParticlePool<K extends number = number> {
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
  private tmp = new Color();

  constructor(scene: Scene, capacity: number, fragmentShader: string,
    private opacity: (age: number) => number = () => 1, renderOrder = 0) {
    if (!Number.isSafeInteger(capacity) || capacity <= 0) throw new RangeError('粒子容量无效');
    this.cap = capacity;
    const f = (k = 1) => new Float32Array(this.cap * k);
    this.px = f(); this.py = f(); this.pz = f(); this.vx = f(); this.vy = f(); this.vz = f();
    this.life = f(); this.max = f(); this.s0 = f(); this.s1 = f(); this.c0 = f(3); this.c1 = f(3); this.a0 = f();
    this.type = new Uint8Array(this.cap); this.add = new Uint8Array(this.cap);
    this.rot = f(); this.spin = f(); this.grav = f(); this.drag = f(); this.stretch = f();
    this.additive = new Layer(scene, this.cap, true, fragmentShader, renderOrder + 1);
    this.alpha = new Layer(scene, this.cap, false, fragmentShader, renderOrder);
  }

  get count() { return this.n; }

  /** 发射一个粒子 */
  spawn(type: K, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size0: number, size1: number,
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
      const env = this.opacity(t);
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
  }

  private move(from: number, to: number): void {
    this.px[to] = this.px[from]!; this.py[to] = this.py[from]!; this.pz[to] = this.pz[from]!;
    this.max[to] = this.max[from]!; this.s0[to] = this.s0[from]!; this.s1[to] = this.s1[from]!;
    for (let k = 0; k < 3; k++) { this.c0[to * 3 + k] = this.c0[from * 3 + k]!; this.c1[to * 3 + k] = this.c1[from * 3 + k]!; }
    this.a0[to] = this.a0[from]!; this.type[to] = this.type[from]!; this.add[to] = this.add[from]!;
    this.rot[to] = this.rot[from]!; this.spin[to] = this.spin[from]!; this.grav[to] = this.grav[from]!; this.drag[to] = this.drag[from]!; this.stretch[to] = this.stretch[from]!;
  }

  dispose(): void {
    for (const { mesh } of [this.additive, this.alpha]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
