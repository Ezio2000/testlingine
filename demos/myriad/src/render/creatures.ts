// 敌人的外观：模拟里它们只是球（会跳、会滚、会飞、会被点燃冻住电晕），这里画成有性格的小怪物。
// 跳跃的拉伸挤压、翅膀拍打、受击闪白、着火发光、冻成冰坨，都由模拟状态驱动。
import {
  BufferAttribute, Color, ConeGeometry, DoubleSide, IcosahedronGeometry,
  Matrix4, type MeshStandardMaterial, PlaneGeometry, Quaternion,
  type Scene, type Texture, TorusGeometry, Vector3, type BufferGeometry as BG,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { visibleDamage } from '../contracts';
import type { Picture, StandIn } from '../picture';
import type { ActorId } from '../catalog';
import models from '../content/actors.json';
import { SURFACE_STATE } from '@ningine/presets/materials';
import { Billboards, disposeOwned, geometry, standardSurface, PointBatch, interpolate, NOISE } from '@ningine/renderer-three';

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
export type Cast = { goblinBody: Piece[]; actors: Record<ActorId, ActorModel> };
const { actors, goblinBody } = models as unknown as Cast;
export const glow = (kind: ActorId) => parseInt(actors[kind].glow.slice(1), 16);

function model(kind: ActorId): BG {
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


export class Creatures {
  private herds = new Map<ActorId, PointBatch>();
  private material: MeshStandardMaterial;
  private readonly bars: Billboards;
  private m = new Matrix4();
  private q = new Quaternion();
  private v = new Vector3();
  private s = new Vector3();
  private up = new Vector3(0, 1, 0);
  private barsShown = new Map<number, { last: number; at: number }>();

  constructor(private scene: Scene, shared: { uState: { value: Texture }; uTime: { value: number } }) {
    this.material = standardSurface(shared, {
      vertexColors: true,
      varyings: 'varying float vPart, vPoint, vSeed; varying vec3 vObj;',
      vertexHeader: 'attribute float aPoint, aPart; attribute vec4 aAnim; uniform float uTime;',
      vertex: `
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
        vPart = aPart; vPoint = aPoint; vObj = position; vSeed = aAnim.y;`,
      fragmentHeader: `uniform float uTime;
        ${NOISE}
        ${SURFACE_STATE}`,
      fragment: `
        vec4 sa, sb; readState(vPoint, sa, sb);
        gEmissive = vec3(0.0); gRough = 0.55;
        vec3 vd = normalize(vViewPosition);
        float rim = pow(1.0 - abs(dot(normalize(vNormal), vd)), 2.5);
        if (vPart > 0.5 && vPart < 1.5) { gEmissive += diffuseColor.rgb * 2.2; gRough = 0.2; }
        if (vPart > 2.5 && vPart < 3.5) {
          float n = vnoise3(vObj * 3.0 + vec3(0.0, uTime * 1.5, 0.0));
          gEmissive += diffuseColor.rgb * (1.2 + 2.0 * smoothstep(0.4, 0.9, n));
          float cr = smoothstep(0.45, 0.55, vnoise3(vObj * 5.0 + uTime * 0.3));
          gEmissive += vec3(1.0, 0.5, 0.12) * cr * 2.5 * step(0.5, sa.g + 0.5);
        }
        if (vPart > 3.5) { gEmissive += diffuseColor.rgb * rim * 0.9; gRough = 0.12; }
        gEmissive += diffuseColor.rgb * rim * 0.25;
        // 状态
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.035), sa.b * 0.85);
        diffuseColor.rgb *= 1.0 - sa.a * 0.25;
        gRough = mix(gRough, 0.15, sa.a * 0.6);
        float frost = sb.r;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.9, 1.0), frost * 0.8);
        gEmissive += vec3(0.5, 0.8, 1.0) * frost * rim * 1.5;
        float flick = 0.6 + 0.4 * sin(uTime * 17.0 + vSeed * 30.0);
        gEmissive += vec3(1.0, 0.4, 0.08) * sa.g * flick * 1.8;
        gEmissive += vec3(1.0, 0.35, 0.08) * pow(sa.r, 1.5) * 1.5;
        gEmissive += vec3(0.55, 0.85, 1.0) * sb.g * (0.5 + 0.5 * sin(uTime * 45.0 + vObj.y * 20.0)) * 2.5;
        gEmissive += vec3(1.0) * sb.b * 2.0;`,
    }, { roughness: 0.55, side: DoubleSide });
    this.bars = new Billboards(scene, 256, 0.13, 20, `
      vec2 q = vUv2;
      float inside = step(0.08, q.y) * step(q.y, 0.92) * step(0.02, q.x) * step(q.x, 0.98);
      float fill = step(q.x, 0.02 + vData.x * 0.96);
      vec3 c = mix(vec3(0.08, 0.06, 0.06), mix(vec3(1.0, 0.3, 0.2), vec3(0.6, 1.0, 0.4), vData.x), fill * inside);
      diffuseColor = vec4(c, vData.y * (0.35 + 0.65 * inside));`);
  }

  private herd(kind: ActorId): PointBatch {
    let batch = this.herds.get(kind);
    if (!batch) {
      batch = new PointBatch(this.scene, model(kind), this.material, { attribute: 'aAnim', size: 4, capacity: 64, receiveShadow: false });
      this.herds.set(kind, batch);
    }
    return batch;
  }

  update(source: Picture, time: number, hit: Map<number, number>): void {
    source.actors((kind, point, object, gait, yaw, vy, phase, radius, damageTick, hp, hpMax) => {
      const h = this.herd(kind);
      if (h.count >= h.capacity) return;
      const roll = gait === 'roll';
      interpolate(source, source.alpha, object, this.v, roll ? this.q : undefined);
      if (!roll) this.q.setFromAxisAngle(this.up, yaw);
      if (gait !== 'fly' && source.deep(this.v.x, this.v.z)) this.v.y -= radius * 0.55;
      this.s.setScalar(radius);
      this.m.compose(this.v, this.q, this.s);
      const sq = gait === 'hop' ? Math.min(1.28, Math.max(0.74, 1 + vy * 0.07 + Math.sin(time * 7 + phase) * 0.03)) : 1;
      h.add(this.m, point, sq, (phase % 12) / 12, actors[kind].flap ?? 7);
      if (source.tick - damageTick <= 1) hit.set(point, 0.25);
      // 只保留上次绘制的样本。跳过多步时，数次小伤害也可能合计超过阈值。
      let bar = this.barsShown.get(point);
      if (!bar) this.barsShown.set(point, bar = { last: hpMax, at: -99 });
      if (visibleDamage(bar.last, hp)) bar.at = time;
      bar.last = hp;
      const since = time - bar.at;
      if (since < 3 && hpMax > 0) this.bars.draw(this.v.x, this.v.y + radius * 1.6 + 0.25, this.v.z,
        Math.max(0.45, radius * 1.8), Math.max(0, hp / hpMax), Math.min(1, (3 - since) * 2));
    });
    for (const h of this.herds.values()) h.finish();
    this.bars.finish();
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
      h.add(this.m, neutral, stretch, (c.phase % 6.28) / 6.28, actors[c.kind].flap ?? 7);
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
    disposeOwned(this.material, this.bars);
  }
}
