// 敌人的外观：模拟里它们只是球（会跳、会滚、会飞、会被点燃冻住电晕），这里画成有性格的小怪物。
// 跳跃的拉伸挤压、翅膀拍打、受击闪白、着火发光、冻成冰坨，都由模拟状态驱动。
import {
  BufferAttribute, Color, ConeGeometry, DoubleSide, IcosahedronGeometry,
  InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion,
  type Scene, type Texture, TorusGeometry, Vector3, type BufferGeometry as BG,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Picture, StandIn } from '../picture';
import type { EnemyKind } from '../catalog';
import models from '../content/actors.json';
import { SURFACE_STATE } from '@ningine/presets/materials';
import { geometry, PointBatch, interpolate, NOISE } from '@ningine/renderer-three';

/** 部件：0 身体 1 发光眼 2 翅膀 3 发光部件 4 凝胶 */
function part(g: BG, color: string, kind = 0): BG {
  const geo = geometry.plainGeometry(g);
  const n = geo.getAttribute('position').count;
  const c = new Color(color);
  const col = new Float32Array(n * 3), k = new Float32Array(n);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; k[i] = kind; }
  geo.setAttribute('color', new BufferAttribute(col, 3));
  geo.setAttribute('aPart', new BufferAttribute(k, 1));
  return geo;
}
const sph = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, d = 3) => {
  const g = new IcosahedronGeometry(r, d); g.scale(sx, sy, sz); g.translate(x, y, z); return g;
};

/** 卡通眼睛：白眼球、深色瞳孔、一点高光 */
const toonEyes = (x: number, y: number, z: number, r: number, iris = '#1a120c') => [
  part(sph(r, x, y, z, 1, 1.1, 0.75, 2), '#fbf6ea'), part(sph(r, -x, y, z, 1, 1.1, 0.75, 2), '#fbf6ea'),
  part(sph(r * 0.52, x * 1.02, y - r * 0.05, z + r * 0.55, 1, 1.1, 0.6, 2), iris), part(sph(r * 0.52, -x * 1.02, y - r * 0.05, z + r * 0.55, 1, 1.1, 0.6, 2), iris),
  part(sph(r * 0.16, x + r * 0.2, y + r * 0.3, z + r * 0.78, 1, 1, 1, 1), '#ffffff', 1), part(sph(r * 0.16, -x + r * 0.2, y + r * 0.3, z + r * 0.78, 1, 1, 1, 1), '#ffffff', 1),
];

type Piece = (geometry.Primitive & { color: string; pair?: boolean; kind?: number })
  | { shape: 'eyes'; position: [number, number, number]; radius: number; color: string }
  | { shape: 'wings' } | { shape: 'halo' } | { shape: 'bands' };
interface ActorModel { glow: string; flap?: number; parts: Piece[]; palette?: Record<string, string> }
export type Cast = { goblinBody: Piece[]; actors: Record<EnemyKind, ActorModel> };
const { actors, goblinBody } = models as unknown as Cast;
export const glow = (kind: EnemyKind) => parseInt(actors[kind].glow.slice(1), 16);

function model(kind: EnemyKind): BG {
  const P: BG[] = [];
  const { palette, parts } = actors[kind];
  for (const p of palette ? [...goblinBody, ...parts] : parts) {
    if (p.shape === 'bands') {
      for (let i = -3; i <= 3; i++) {
        const t = new TorusGeometry(Math.cos(i * 0.36) * 1.0, 0.07, 5, 24);
        t.translate(0, 0, Math.sin(i * 0.36) * 1.0);
        P.push(part(t, '#8fb6cc'));
      }
    } else if (p.shape === 'wings') {
      for (const s of [1, -1]) {
        const w = new PlaneGeometry(2.2, 1.2, 4, 1);
        w.rotateX(-Math.PI / 2);
        w.translate(s * 1.75, 0.1, -0.1);
        const pos = w.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), z = pos.getZ(i);
          pos.setZ(i, z - Math.abs(Math.sin(x * 2.2)) * 0.35 * (Math.abs(x) - 0.6));
        }
        P.push(part(w, '#5a3a6a', 2));
      }
    } else if (p.shape === 'halo') {
      for (let i = 0; i < 5; i++) P.push(part(new ConeGeometry(0.14, 0.7, 5)
        .rotateX(-0.3).rotateZ(Math.sin(i * 1.3) * 0.5).translate(Math.sin(i * 1.3) * 0.45, 0.95, -0.2 + Math.cos(i * 1.3) * 0.3), '#e4fbff', 4));
    } else {
      const color = palette?.[p.color] ?? p.color;
      if (p.shape === 'eyes') P.push(...toonEyes(...p.position, p.radius, color));
      else {
        P.push(part(geometry.primitive(p), color, p.kind));
        if (p.pair) {
          const [x, y, z] = p.position!, [rx, ry, rz] = p.rotation ?? [0, 0, 0];
          P.push(part(geometry.primitive({ ...p, position: [-x, y, z], rotation: [rx, ry, -rz] }), color, p.kind));
        }
      }
    }
  }
  const g = mergeGeometries(P);
  g.computeBoundingSphere();
  return g;
}


class Herd extends PointBatch {
  constructor(scene: Scene, geometry: BG, material: MeshStandardMaterial) {
    super(scene, geometry, material, { attribute: 'aAnim', size: 4, capacity: 64, receiveShadow: false });
  }

  addFoe(matrix: Matrix4, point: number, stretch: number, phase: number, kind: EnemyKind): void {
    this.add(matrix, point, stretch, phase, actors[kind].flap ?? 7, 0);
  }
}

export class Creatures {
  private herds = new Map<EnemyKind, Herd>();
  private material: MeshStandardMaterial;
  private bars: InstancedMesh;
  private barData: InstancedBufferAttribute;
  private m = new Matrix4();
  private q = new Quaternion();
  private v = new Vector3();
  private s = new Vector3();
  private up = new Vector3(0, 1, 0);
  private barsShown = new Map<number, { hit: number; at: number }>();

  constructor(private scene: Scene, shared: { uState: { value: Texture }; uTime: { value: number } }) {
    const u = { ...shared };
    const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, side: DoubleSide });
    m.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aPoint; attribute float aPart; attribute vec4 aAnim;
          uniform float uTime;
          varying float vPart; varying float vPoint; varying vec3 vObj; varying float vSeed;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          // aAnim: x 挤压拉伸 y 相位 z 拍翅频率 w 保留
          float sq = aAnim.x;
          transformed.y *= sq;
          transformed.xz *= inversesqrt(max(sq, 0.2));
          if (aPart > 1.5 && aPart < 2.5) {
            float f = sin(uTime * aAnim.z + aAnim.y * 6.28) * 0.75;
            float side = sign(transformed.x);
            float d = abs(transformed.x) - 0.6;
            if (d > 0.0) { transformed.y += sin(f) * d * side * side; transformed.x = side * (0.6 + d * cos(f)); }
          }
          vPart = aPart; vPoint = aPoint; vObj = position; vSeed = aAnim.y;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uTime;
          varying float vPart; varying float vPoint; varying vec3 vObj; varying float vSeed;
          ${NOISE}
          ${SURFACE_STATE}
          vec3 gE; float gR;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec4 sa, sb; readState(vPoint, sa, sb);
          gE = vec3(0.0); gR = 0.55;
          vec3 vd = normalize(vViewPosition);
          float rim = pow(1.0 - abs(dot(normalize(vNormal), vd)), 2.5);
          if (vPart > 0.5 && vPart < 1.5) { gE += diffuseColor.rgb * 2.2; gR = 0.2; }
          if (vPart > 2.5 && vPart < 3.5) {
            float n = vnoise3(vObj * 3.0 + vec3(0.0, uTime * 1.5, 0.0));
            gE += diffuseColor.rgb * (1.2 + 2.0 * smoothstep(0.4, 0.9, n));
            float cr = smoothstep(0.45, 0.55, vnoise3(vObj * 5.0 + uTime * 0.3));
            gE += vec3(1.0, 0.5, 0.12) * cr * 2.5 * step(0.5, sa.g + 0.5);
          }
          if (vPart > 3.5) { gE += diffuseColor.rgb * rim * 0.9; gR = 0.12; }
          gE += diffuseColor.rgb * rim * 0.25;
          // 状态
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.035), sa.b * 0.85);
          diffuseColor.rgb *= 1.0 - sa.a * 0.25;
          gR = mix(gR, 0.15, sa.a * 0.6);
          float frost = sb.r;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.9, 1.0), frost * 0.8);
          gE += vec3(0.5, 0.8, 1.0) * frost * rim * 1.5;
          float flick = 0.6 + 0.4 * sin(uTime * 17.0 + vSeed * 30.0);
          gE += vec3(1.0, 0.4, 0.08) * sa.g * flick * 1.8;
          gE += vec3(1.0, 0.35, 0.08) * pow(sa.r, 1.5) * 1.5;
          gE += vec3(0.55, 0.85, 1.0) * sb.g * (0.5 + 0.5 * sin(uTime * 45.0 + vObj.y * 20.0)) * 2.5;
          gE += vec3(1.0) * sb.b * 2.0;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gR;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gE;');
    };
    this.material = m;
    // 血条：朝向相机的小条
    const bar = new PlaneGeometry(1, 0.13);
    this.barData = new InstancedBufferAttribute(new Float32Array(256 * 2), 2);
    bar.setAttribute('aBar', this.barData);
    const bm = new MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false });
    bm.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aBar; varying vec2 vBar; varying vec2 vUv2;')
        .replace('#include <project_vertex>', `
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float w = length(instanceMatrix[0].xyz);
          vec4 mvPosition = center + vec4(position.x * w, position.y * w, 0.0, 0.0);
          gl_Position = projectionMatrix * mvPosition;
          vBar = aBar; vUv2 = uv;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vBar; varying vec2 vUv2;')
        .replace('#include <color_fragment>', `
          vec2 q = vUv2;
          float inside = step(0.08, q.y) * step(q.y, 0.92) * step(0.02, q.x) * step(q.x, 0.98);
          float fill = step(q.x, 0.02 + vBar.x * 0.96);
          vec3 c = mix(vec3(0.08, 0.06, 0.06), mix(vec3(1.0, 0.3, 0.2), vec3(0.6, 1.0, 0.4), vBar.x), fill * inside);
          diffuseColor = vec4(c, vBar.y * (0.35 + 0.65 * inside));`);
    };
    this.bars = new InstancedMesh(bar, bm, 256);
    this.bars.frustumCulled = false;
    this.bars.renderOrder = 20;
    this.bars.count = 0;
    scene.add(this.bars);
  }

  private herd(kind: EnemyKind): Herd {
    let h = this.herds.get(kind);
    if (!h) { h = new Herd(this.scene, model(kind), this.material); this.herds.set(kind, h); }
    return h;
  }

  update(source: Picture, time: number, hit: Map<number, number>): void {
    let bars = 0;
    source.actors((kind, point, object, gait, yaw, vy, phase, radius, damageTick, health) => {
      const h = this.herd(kind);
      if (h.count >= h.capacity) return;
      const roll = gait === 'roll';
      interpolate(source, source.alpha, object, this.v, roll ? this.q : undefined);
      if (!roll) this.q.setFromAxisAngle(this.up, yaw);
      if (gait !== 'fly' && source.deep(this.v.x, this.v.z)) this.v.y -= radius * 0.55;
      this.s.setScalar(radius);
      this.m.compose(this.v, this.q, this.s);
      const sq = gait === 'hop' ? Math.min(1.28, Math.max(0.74, 1 + vy * 0.07 + Math.sin(time * 7 + phase) * 0.03)) : 1;
      h.addFoe(this.m, point, sq, (phase % 12) / 12, kind);
      // 闪光和血条共享受击时刻，掉帧时仍能接住上一次受击。
      if (damageTick < 0) return;
      if (source.tick - damageTick <= 1) hit.set(point, 0.25);
      let bar = this.barsShown.get(point);
      if (bar?.hit !== damageTick) {
        bar = { hit: damageTick, at: time };
        this.barsShown.set(point, bar);
      }
      const since = time - bar.at;
      if (since < 3 && bars < 256) {
        const fade = Math.min(1, (3 - since) * 2);
        const w = Math.max(0.45, radius * 1.8);
        this.m.compose(this.v.set(this.v.x, this.v.y + radius * 1.6 + 0.25, this.v.z), this.q.identity(), this.s.set(w, w, w));
        this.bars.setMatrixAt(bars, this.m);
        (this.barData.array as Float32Array)[bars * 2] = Math.max(0, health);
        (this.barData.array as Float32Array)[bars * 2 + 1] = fade;
        bars++;
      }
    });
    for (const h of this.herds.values()) h.finish();
    this.bars.count = bars;
    this.bars.instanceMatrix.needsUpdate = true;
    this.barData.needsUpdate = true;
  }

  /**
   * 布置阶段的敌情预览：不在模拟里的、原地待命的敌人模型（裂隙旁边一字排开）。
   * neutral 是一个状态始终平常的点，用来读状态纹理。
   */
  preview(list: readonly StandIn[], time: number, neutral: number): void {
    for (const c of list) {
      const h = this.herd(c.kind);
      if (h.count >= h.capacity) continue;
      const { radius: r, fly } = c;
      const bob = fly ? Math.sin(time * 2.2 + c.phase) * 0.18 : Math.max(0, Math.sin(time * 4 + c.phase)) * 0.08;
      this.v.set(c.x, c.y + r + bob, c.z);
      this.q.setFromAxisAngle(this.up, c.yaw + Math.sin(time * 0.7 + c.phase) * 0.25);
      this.s.set(r, r, r);
      this.m.compose(this.v, this.q, this.s);
      const stretch = fly ? 1 : 1 + Math.sin(time * 4 + c.phase) * 0.06;
      h.addFoe(this.m, neutral, stretch, (c.phase % 6.28) / 6.28, c.kind);
    }
    for (const h of this.herds.values()) h.finish();
    this.bars.count = 0;
  }

  /** 换到另一局：血条记忆清空 */
  reset(): void {
    this.barsShown.clear();
  }

  dispose(): void {
    for (const h of this.herds.values()) h.dispose();
    this.material.dispose();
    this.bars.removeFromParent();
    this.bars.geometry.dispose();
    (this.bars.material as MeshBasicMaterial).dispose();
    this.bars.dispose();
  }
}
