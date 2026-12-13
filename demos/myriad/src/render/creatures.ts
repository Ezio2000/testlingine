// 敌人的外观：模拟里它们只是球（会跳、会滚、会飞、会被点燃冻住电晕），这里画成有性格的小怪物。
// 跳跃的拉伸挤压、翅膀拍打、受击闪白、着火发光、冻成冰坨，都由模拟状态驱动。
import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, IcosahedronGeometry,
  InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion,
  type Scene, SphereGeometry, type Texture, TorusGeometry, Vector3, type BufferGeometry as BG,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Foe, Session } from '../game/session';
import { KINDS } from '../game/kinds';
import type { EnemyKind } from '../levels/types';
import { NOISE } from './glsl';
import { STATE_GLSL } from './state';

/** 部件：0 身体 1 发光眼 2 翅膀 3 发光部件 4 凝胶 */
function part(g: BG, color: string, kind = 0): BG {
  const geo = (g.index ? g.toNonIndexed() : g) as BG;
  for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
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
const cone = (r: number, h: number, x: number, y: number, z: number, rx = 0, rz = 0, ry = 0, seg = 8) => {
  const g = new ConeGeometry(r, h, seg); g.rotateX(rx); g.rotateZ(rz); g.rotateY(ry); g.translate(x, y, z); return g;
};
const eyes = (x: number, y: number, z: number, r: number, color: string, glow = true) => [
  part(sph(r, x, y, z, 1, 1, 0.7, 2), color, glow ? 1 : 0), part(sph(r, -x, y, z, 1, 1, 0.7, 2), color, glow ? 1 : 0),
];
/** 卡通眼睛：白眼球、深色瞳孔、一点高光 */
const toonEyes = (x: number, y: number, z: number, r: number, iris = '#1a120c') => [
  part(sph(r, x, y, z, 1, 1.1, 0.75, 2), '#fbf6ea'), part(sph(r, -x, y, z, 1, 1.1, 0.75, 2), '#fbf6ea'),
  part(sph(r * 0.52, x * 1.02, y - r * 0.05, z + r * 0.55, 1, 1.1, 0.6, 2), iris), part(sph(r * 0.52, -x * 1.02, y - r * 0.05, z + r * 0.55, 1, 1.1, 0.6, 2), iris),
  part(sph(r * 0.16, x + r * 0.2, y + r * 0.3, z + r * 0.78, 1, 1, 1, 1), '#ffffff', 1), part(sph(r * 0.16, -x + r * 0.2, y + r * 0.3, z + r * 0.78, 1, 1, 1, 1), '#ffffff', 1),
];

function model(kind: EnemyKind): BG {
  const P: BG[] = [];
  switch (kind) {
    case 'slime':
      P.push(part(sph(1, 0, -0.08, 0, 1.12, 0.86, 1.12, 4), '#6ee05a', 4));
      P.push(part(sph(0.45, 0, -0.1, 0.1, 1, 1, 1, 2), '#2f8a2a', 4));
      P.push(...eyes(0.32, 0.28, 0.78, 0.15, '#101418', false));
      P.push(part(sph(0.05, 0.36, 0.34, 0.9, 1, 1, 1, 1), '#ffffff', 1), part(sph(0.05, -0.28, 0.34, 0.9, 1, 1, 1, 1), '#ffffff', 1));
      break;
    case 'goblin': case 'drummer': {
      const skin = kind === 'goblin' ? '#6fa23a' : '#b8703c';
      P.push(part(sph(0.82, 0, -0.1, 0, 1, 1.05, 0.92, 3), skin));
      P.push(part(sph(0.62, 0, 0.62, 0.12, 1.05, 0.95, 1, 3), skin));
      P.push(part(cone(0.18, 0.75, 0.72, 0.85, 0, 0, -1.25), skin), part(cone(0.18, 0.75, -0.72, 0.85, 0, 0, 1.25), skin));
      P.push(part(cone(0.1, 0.3, 0, 0.55, 0.78, Math.PI / 2), '#4e7a28'));
      P.push(...toonEyes(0.25, 0.78, 0.6, 0.15, kind === 'goblin' ? '#3a2408' : '#1a1a3a'));
      P.push(part(new TorusGeometry(0.72, 0.14, 6, 16).rotateX(Math.PI / 2).translate(0, -0.45, 0), kind === 'goblin' ? '#6b4a2a' : '#3a5a8a'));
      P.push(part(sph(0.22, 0.38, -0.82, 0.1, 1, 0.6, 1.3, 2), '#3d2a18'), part(sph(0.22, -0.38, -0.82, 0.1, 1, 0.6, 1.3, 2), '#3d2a18'));
      if (kind === 'goblin') {
        P.push(part(new CylinderGeometry(0.07, 0.12, 0.9, 6).rotateZ(-0.5).translate(0.95, 0.05, 0.25), '#7a5232'));
      } else {
        P.push(part(new CylinderGeometry(0.42, 0.42, 0.38, 14).rotateX(Math.PI / 2).translate(0, -0.05, 0.75), '#c84a3a'));
        P.push(part(new CylinderGeometry(0.43, 0.43, 0.04, 14).rotateX(Math.PI / 2).translate(0, -0.05, 0.95), '#f0e0c0'));
        P.push(part(new TorusGeometry(0.62, 0.07, 6, 16).rotateX(Math.PI / 2).translate(0, 1.0, 0.1), '#e0b040'));
      }
      break;
    }
    case 'ogre':
      P.push(part(sph(0.95, 0, -0.12, 0, 1.05, 0.95, 0.95, 3), '#8a7a96'));
      P.push(part(sph(0.55, 0, -0.25, 0.42, 1.1, 0.9, 0.8, 3), '#b4a2b8'));
      P.push(part(sph(0.42, 0, 0.72, 0.28, 1, 0.9, 1, 3), '#8a7a96'));
      P.push(part(cone(0.08, 0.32, 0.2, 0.55, 0.62, -0.4), '#f4ecd8'), part(cone(0.08, 0.32, -0.2, 0.55, 0.62, -0.4), '#f4ecd8'));
      P.push(...toonEyes(0.17, 0.86, 0.58, 0.1, '#5a0a0a'));
      P.push(part(sph(0.34, 0.92, -0.1, 0.1, 1, 1.2, 1, 2), '#7a6a86'), part(sph(0.34, -0.92, -0.1, 0.1, 1, 1.2, 1, 2), '#7a6a86'));
      break;
    case 'beetle': {
      P.push(part(sph(1, 0, 0, 0, 1, 1, 1, 3), '#3d5c78'));
      for (let i = -3; i <= 3; i++) {
        const t = new TorusGeometry(Math.cos(i * 0.36) * 1.0, 0.07, 5, 24);
        t.translate(0, 0, Math.sin(i * 0.36) * 1.0);
        P.push(part(t, '#8fb6cc'));
      }
      P.push(...eyes(0.25, 0.2, 0.95, 0.09, '#9affea'));
      break;
    }
    case 'bat': {
      P.push(part(sph(0.85, 0, 0, 0, 1, 0.95, 1.05, 3), '#3a2e4a'));
      P.push(part(cone(0.22, 0.6, 0.4, 0.85, 0, 0, -0.35), '#3a2e4a'), part(cone(0.22, 0.6, -0.4, 0.85, 0, 0, 0.35), '#3a2e4a'));
      P.push(...eyes(0.28, 0.25, 0.75, 0.13, '#ff3a4a'));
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
      break;
    }
    case 'imp':
      P.push(part(sph(0.9, 0, 0, 0, 1, 1.05, 1, 3), '#3a1408', 3));
      P.push(part(cone(0.16, 0.55, 0.45, 0.95, 0, 0, -0.5), '#1a0804'), part(cone(0.16, 0.55, -0.45, 0.95, 0, 0, 0.5), '#1a0804'));
      P.push(...eyes(0.28, 0.3, 0.75, 0.14, '#fff2a0'));
      break;
    case 'wisp':
      P.push(part(sph(0.95, 0, 0, 0, 1, 1.1, 1, 3), '#bdf4ff', 4));
      P.push(part(sph(0.45, 0, 0.05, 0, 1, 1, 1, 2), '#ffffff', 3));
      for (let i = 0; i < 5; i++) P.push(part(cone(0.14, 0.7, Math.sin(i * 1.3) * 0.45, 0.95, -0.2 + Math.cos(i * 1.3) * 0.3, -0.3, Math.sin(i * 1.3) * 0.5, 0, 5), '#e4fbff', 4));
      P.push(...eyes(0.26, 0.2, 0.82, 0.12, '#1a5aa0', false));
      break;
    case 'golem':
      P.push(part(new IcosahedronGeometry(1, 1), '#ffb340', 3));
      P.push(part(sph(0.35, 0, 0, 0.9, 1, 1, 0.5, 2), '#fff4c0', 1));
      break;
    case 'titan':
      P.push(part(new IcosahedronGeometry(1, 1), '#c09aff', 3));
      P.push(part(new TorusGeometry(1.25, 0.06, 6, 40), '#ffd36b', 3));
      P.push(part(new TorusGeometry(1.25, 0.06, 6, 40).rotateX(Math.PI / 2), '#ffd36b', 3));
      break;
    case 'wyvern':
      P.push(part(sph(1, 0, 0, 0, 0.85, 0.8, 1.35, 3), '#4f7040'));
      P.push(part(sph(0.55, 0, -0.18, 0.2, 1, 0.6, 1.4, 2), '#b89a6a'));
      P.push(part(sph(0.5, 0, 0.45, 1.45, 0.8, 0.75, 1.2, 3), '#4f7040'));
      P.push(part(cone(0.08, 0.5, 0.22, 0.85, 1.25, -0.6), '#e8dcc0'), part(cone(0.08, 0.5, -0.22, 0.85, 1.25, -0.6), '#e8dcc0'));
      P.push(part(cone(0.35, 1.6, 0, 0, -1.7, -Math.PI / 2), '#4f7040'));
      P.push(...toonEyes(0.24, 0.62, 1.72, 0.1, '#3a2a00'));
      break;
  }
  const g = mergeGeometries(P);
  g.computeBoundingSphere();
  return g;
}

const ROLLERS = new Set<EnemyKind>(['beetle', 'golem', 'titan']);

class Herd {
  mesh: InstancedMesh;
  pts: InstancedBufferAttribute;
  anim: InstancedBufferAttribute;
  count = 0;
  constructor(scene: Scene, geometry: BG, material: MeshStandardMaterial, cap = 64) {
    this.pts = new InstancedBufferAttribute(new Float32Array(cap), 1);
    this.anim = new InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const g = geometry.clone();
    g.setAttribute('aPoint', this.pts);
    g.setAttribute('aAnim', this.anim);
    this.mesh = new InstancedMesh(g, material, cap);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }
}

export class Creatures {
  private herds = new Map<EnemyKind, Herd>();
  private material: MeshStandardMaterial;
  private bars: InstancedMesh;
  private barData: InstancedBufferAttribute;
  private m = new Matrix4();
  private q = new Quaternion();
  private q2 = new Quaternion();
  private v = new Vector3();
  private s = new Vector3();
  private up = new Vector3(0, 1, 0);
  private lastHp = new Map<number, number>();
  private barTime = new Map<number, number>();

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
          ${STATE_GLSL}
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

  update(session: Session, time: number, hit: Map<number, number>): void {
    const view = session.view, t = view.transforms, prev = session.driver.prev, alpha = session.alpha;
    for (const h of this.herds.values()) h.count = 0;
    let bars = 0;
    for (const foe of session.foes.values()) {
      if (!view.pointAlive[foe.core]) continue;
      const h = this.herd(foe.kind);
      if (h.count >= 64) continue;
      const o = foe.object * 7;
      const valid = o + 6 < prev.length && (prev[o + 6] !== 0 || prev[o + 3] !== 0);
      const a = valid ? alpha : 1;
      this.v.set(
        valid ? prev[o]! + (t[o]! - prev[o]!) * a : t[o]!,
        valid ? prev[o + 1]! + (t[o + 1]! - prev[o + 1]!) * a : t[o + 1]!,
        valid ? prev[o + 2]! + (t[o + 2]! - prev[o + 2]!) * a : t[o + 2]!,
      );
      const r = foe.info.radius;
      if (ROLLERS.has(foe.kind)) {
        this.q.set(t[o + 3]!, t[o + 4]!, t[o + 5]!, t[o + 6]!);
        if (valid && a < 1) { this.q2.set(prev[o + 3]!, prev[o + 4]!, prev[o + 5]!, prev[o + 6]!).slerp(this.q, a); this.q.copy(this.q2); }
      } else {
        this.q.setFromAxisAngle(this.up, foe.yaw);
      }
      const shape = view.pointShape(foe.core);
      const radius = shape.kind === 'sphere' ? shape.radius : r;
      // 被淹的敌人沉下去一些
      const liquid = session.liquidAt(this.v.x, this.v.z);
      if (liquid && liquid.kind === 'deep' && !foe.info.altitude) this.v.y -= radius * 0.55;
      this.s.set(radius, radius, radius);
      this.m.compose(this.v, this.q, this.s);
      const i = h.count++;
      this.m.toArray(h.mesh.instanceMatrix.array, i * 16);
      (h.pts.array as Float32Array)[i] = foe.core;
      const vy = foe.vy;
      const sq = foe.info.gait === 'hop' ? Math.min(1.28, Math.max(0.74, 1 + vy * 0.07 + Math.sin(time * 7 + foe.phase) * 0.03)) : 1;
      const an = h.anim.array as Float32Array;
      an[i * 4] = sq; an[i * 4 + 1] = (foe.phase % 12) / 12; an[i * 4 + 2] = foe.kind === 'bat' ? 16 : 7; an[i * 4 + 3] = 0;
      // 受击闪光
      if (foe.hit === session.tick || foe.hit === session.tick - 1) hit.set(foe.core, 0.25);
      // 血条：受伤后显示几秒
      const prevHp = this.lastHp.get(foe.core) ?? foe.hpMax;
      if (foe.hp < prevHp - 0.5) this.barTime.set(foe.core, time);
      this.lastHp.set(foe.core, foe.hp);
      const since = time - (this.barTime.get(foe.core) ?? -99);
      if (since < 3 && bars < 256 && foe.hpMax > 0) {
        const fade = Math.min(1, (3 - since) * 2);
        const w = Math.max(0.45, radius * 1.8);
        this.m.compose(this.v.set(this.v.x, this.v.y + radius * 1.6 + 0.25, this.v.z), this.q.identity(), this.s.set(w, w, w));
        this.bars.setMatrixAt(bars, this.m);
        (this.barData.array as Float32Array)[bars * 2] = Math.max(0, foe.hp / foe.hpMax);
        (this.barData.array as Float32Array)[bars * 2 + 1] = fade;
        bars++;
      }
    }
    for (const h of this.herds.values()) {
      h.mesh.count = h.count;
      h.mesh.instanceMatrix.needsUpdate = true;
      h.pts.needsUpdate = true;
      h.anim.needsUpdate = true;
    }
    this.bars.count = bars;
    this.bars.instanceMatrix.needsUpdate = true;
    this.barData.needsUpdate = true;
  }

  /**
   * 布置阶段的敌情预览：不在模拟里的、原地待命的敌人模型（裂隙旁边一字排开）。
   * neutral 是一个状态始终平常的点，用来读状态纹理。
   */
  preview(list: readonly { kind: EnemyKind; x: number; y: number; z: number; yaw: number; phase: number }[], time: number, neutral: number): void {
    for (const h of this.herds.values()) h.count = 0;
    for (const c of list) {
      const h = this.herd(c.kind);
      if (h.count >= 64) continue;
      const info = KINDS[c.kind];
      const r = info.radius;
      const fly = info.gait === 'fly';
      const bob = fly ? Math.sin(time * 2.2 + c.phase) * 0.18 : Math.max(0, Math.sin(time * 4 + c.phase)) * 0.08;
      this.v.set(c.x, c.y + r + bob, c.z);
      this.q.setFromAxisAngle(this.up, c.yaw + Math.sin(time * 0.7 + c.phase) * 0.25);
      this.s.set(r, r, r);
      this.m.compose(this.v, this.q, this.s);
      const i = h.count++;
      this.m.toArray(h.mesh.instanceMatrix.array, i * 16);
      (h.pts.array as Float32Array)[i] = neutral;
      const an = h.anim.array as Float32Array;
      an[i * 4] = fly ? 1 : 1 + Math.sin(time * 4 + c.phase) * 0.06; an[i * 4 + 1] = (c.phase % 6.28) / 6.28; an[i * 4 + 2] = c.kind === 'bat' ? 16 : 7; an[i * 4 + 3] = 0;
    }
    for (const h of this.herds.values()) {
      h.mesh.count = h.count;
      h.mesh.instanceMatrix.needsUpdate = true;
      h.pts.needsUpdate = true;
      h.anim.needsUpdate = true;
    }
    this.bars.count = 0;
  }

  /** 换到另一局：血条记忆清空 */
  reset(): void {
    this.lastHp.clear();
    this.barTime.clear();
  }

  dispose(): void {
    for (const h of this.herds.values()) { h.mesh.removeFromParent(); h.mesh.geometry.dispose(); }
    this.material.dispose();
    this.bars.removeFromParent();
    this.bars.geometry.dispose();
  }
}

export type { Foe, BufferGeometry, SphereGeometry };
