// 地形网格：每根地形柱顶面是 3×3 的九宫格，只在暴露的一侧做倒角，平地之间无缝。
// 顶点烘焙环境光遮蔽；着色器三平面采样贴图数组，并按点状态叠加焦黑、霜冻、潮湿、燃烧与带电。
import {
  BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, type Scene, type Texture,
} from 'three';
import type { SimView } from '@ningine/core';
import type { BuiltLevel, Column } from '../levels/types';
import type { Theme } from '../levels/themes';
import { NOISE, TRIPLANAR } from './glsl';
import { STATE_GLSL } from './state';
import type { TextureSet } from './texgen';

const BEVEL = 0.07;
const CHUNK = 8;

interface Cell { top: number; bottom: number; col: Column | null; bed: boolean }

export interface TerrainUniforms {
  uAlbedo: { value: Texture };
  uNormal: { value: Texture };
  uState: { value: Texture };
  uTime: { value: number };
  uGlow: { value: Color };
  uBed: { value: Color };
}

export function terrainMaterial(u: TerrainUniforms): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aLayers; attribute vec2 aPoint; attribute float aAo; attribute float aKind;
        varying vec3 vWPos; varying vec3 vWNorm; varying vec2 vLayers; varying vec2 vPoint; varying float vAo; varying float vKind;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNorm = normalize(mat3(modelMatrix) * objectNormal);
        vLayers = aLayers; vPoint = aPoint; vAo = aAo; vKind = aKind;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        uniform sampler2DArray uAlbedo; uniform sampler2DArray uNormal;
        uniform float uTime; uniform vec3 uGlow; uniform vec3 uBed;
        varying vec3 vWPos; varying vec3 vWNorm; varying vec2 vLayers; varying vec2 vPoint; varying float vAo; varying float vKind;
        ${NOISE}
        ${TRIPLANAR}
        ${STATE_GLSL}
        vec3 gEmissive; float gRough;`)
      .replace('#include <map_fragment>', `
        vec3 wn = normalize(vWNorm);
        vec4 sa, sb;
        bool hasCap = vLayers.x >= 0.0 && vPoint.x >= 0.0;
        if (hasCap) readState(vPoint.x, sa, sb); else { sa = vec4(0.0); sb = vec4(0.0, 0.0, 0.0, 1.0); }
        float capAlive = hasCap ? sb.a : 0.0;
        float depth = vPoint.y - vWPos.y;
        float wob = vnoise3(vWPos * vec3(5.0, 1.0, 5.0)) * 0.12 + vnoise3(vWPos * 13.0) * 0.05;
        float capMix = capAlive * max(smoothstep(0.45, 0.75, wn.y), 1.0 - smoothstep(0.07 + wob, 0.13 + wob, depth));
        Surf side = triplanar(uAlbedo, uNormal, vLayers.y, vWPos, wn, 0.42, 6.0);
        Surf cap = side;
        if (capMix > 0.001) cap = triplanar(uAlbedo, uNormal, vLayers.x, vWPos, wn, 0.5, 6.0);
        vec3 alb = mix(side.albedo, cap.albedo, capMix);
        float rough = mix(side.rough, cap.rough, capMix);
        vec3 tn = normalize(mix(side.n, cap.n, capMix));
        float hgt = mix(side.height, cap.height, capMix);
        float glow = mix(side.glow, cap.glow, capMix);
        // 宏观色彩起伏，打破平铺感
        float macro = vnoise3(vWPos * 0.13) * 0.6 + vnoise3(vWPos * 0.41) * 0.4;
        alb *= 0.82 + 0.36 * macro;
        alb *= mix(0.62, 1.0, hgt) * vAo;
        if (vKind > 0.5 && vKind < 1.5) { alb *= uBed; rough = 0.6; }
        // 状态：焦黑、潮湿、霜冻、燃烧、高温、带电
        float charred = sa.b * capMix;
        float ember = smoothstep(0.66, 0.92, vnoise3(vWPos * 10.0 + vec3(0.0, uTime * 0.6, 0.0)));
        float ash = vnoise3(vWPos * 2.3) * 0.6 + vnoise3(vWPos * 9.0) * 0.4;
        vec3 burnt = mix(vec3(0.03, 0.026, 0.024), vec3(0.16, 0.15, 0.14), smoothstep(0.35, 0.8, ash)) * (0.75 + hgt * 0.5);
        alb = mix(alb, burnt, charred);
        float wet = sa.a * capMix;
        alb *= 1.0 - wet * 0.38;
        rough = mix(rough, 0.18, wet * 0.85);
        float frost = sb.r * capMix;
        alb = mix(alb, vec3(0.82, 0.9, 0.98) * (0.85 + hgt * 0.2), frost * 0.85);
        rough = mix(rough, 0.3, frost);
        float flick = 0.55 + 0.45 * vnoise3(vWPos * 3.0 + vec3(uTime * 2.3, uTime * 3.1, 0.0));
        float firePatch = smoothstep(0.5, 0.92, vnoise3(vWPos * 3.1 + vec3(0.0, uTime * 0.9, uTime * 0.4)));
        gEmissive = vec3(1.0, 0.28, 0.04) * sa.g * capMix * (0.02 + firePatch * 0.4) * flick;
        gEmissive += vec3(1.0, 0.25, 0.04) * smoothstep(0.75, 1.0, sa.r) * 0.6 * (1.0 - capMix * 0.7);
        gEmissive += vec3(1.0, 0.25, 0.04) * charred * ember * smoothstep(0.02, 0.35, sa.r) * 0.7 * (1.0 - frost);
        gEmissive += vec3(0.45, 0.75, 1.0) * sb.g * (0.5 + 0.5 * sin(uTime * 40.0 + vWPos.x * 9.0)) * 1.5;
        gEmissive += uGlow * glow * 1.6;
        gRough = clamp(rough, 0.04, 1.0);
        diffuseColor.rgb = alb;
        vec3 gN = tn;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gN, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEmissive;');
  };
  return m;
}

export class Terrain {
  readonly meshes = new Map<number, Mesh>();
  private cells: Cell[];
  private baseAlive: Uint8Array;
  private readonly bases = new Map<number, Column>();
  private readonly changed = new Set<Column>();
  private chunkX: number;
  private chunkZ: number;
  readonly material: MeshStandardMaterial;

  constructor(private level: BuiltLevel, private textures: TextureSet, private theme: Theme, private scene: Scene, uniforms: TerrainUniforms) {
    const { width: W, depth: D } = level;
    this.cells = new Array(W * D);
    for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
      const c = level.columns[z * W + x] ?? null;
      if (c && c.basePoint >= 0) this.bases.set(c.basePoint, c);
      this.cells[z * W + x] = c ? { top: c.top, bottom: c.bottom, col: c, bed: false } : { top: -Infinity, bottom: 0, col: null, bed: false };
    }
    for (const l of level.liquids) {
      if (l.kind === 'ice') { this.cells[l.z * W + l.x] = { top: l.level - 3.2, bottom: l.level - 4.5, col: null, bed: true }; continue; }
      this.cells[l.z * W + l.x] = { top: l.bed, bottom: Math.min(l.bed - 0.5, -1.5), col: null, bed: true };
    }
    this.baseAlive = new Uint8Array(W * D).fill(1);
    this.chunkX = Math.ceil(W / CHUNK);
    this.chunkZ = Math.ceil(D / CHUNK);
    this.material = terrainMaterial(uniforms);
    for (let cz = 0; cz < this.chunkZ; cz++) for (let cx = 0; cx < this.chunkX; cx++) this.build(cx, cz);
  }

  private cell(x: number, z: number): Cell | null {
    const { width: W, depth: D } = this.level;
    if (x < 0 || z < 0 || x >= W || z >= D) return null;
    const c = this.cells[z * W + x]!;
    return c.top === -Infinity ? null : c;
  }

  private layer(name: string | null, fallback: string): number {
    const idx = this.textures.index;
    if (name && idx.has(name)) return idx.get(name)!;
    return idx.get(fallback) ?? 0;
  }

  private build(cx: number, cz: number): void {
    const key = cz * this.chunkX + cx;
    const old = this.meshes.get(key);
    if (old) { this.scene.remove(old); old.geometry.dispose(); this.meshes.delete(key); }
    const pos: number[] = [], nor: number[] = [], lay: number[] = [], pts: number[] = [], ao: number[] = [], kind: number[] = [];
    const W = this.level.width;
    const sideFor = (c: Cell) => this.layer(c.col?.base ?? 'Bedrock', 'Bedrock');
    const capFor = (c: Cell) => c.bed ? this.layer('Sand', 'Bedrock') : c.col?.cap ? this.layer(c.col.cap, 'Bedrock') : -1;
    const tri = (a: number[], b: number[], c: number[], la: number[], pa: number[], aa: number[], k: number) => {
      const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
      const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (const [p, o] of [[a, aa[0]!], [b, aa[1]!], [c, aa[2]!]] as const) {
        pos.push(p[0]!, p[1]!, p[2]!); nor.push(nx, ny, nz); lay.push(la[0]!, la[1]!); pts.push(pa[0]!, pa[1]!); ao.push(o); kind.push(k);
      }
    };
    for (let z = cz * CHUNK; z < Math.min(this.level.depth, (cz + 1) * CHUNK); z++) {
      for (let x = cx * CHUNK; x < Math.min(W, (cx + 1) * CHUNK); x++) {
        const c = this.cell(x, z);
        if (!c || !this.baseAlive[z * W + x]) continue;
        const top = c.top, bottom = c.bottom;
        const capPoint = c.col && c.col.cap ? c.col.capPoint : -1;
        const la = [capFor(c), sideFor(c)];
        const pa = [capPoint, top];
        const k = c.bed ? 1 : 0;
        const nb = (dx: number, dz: number) => {
          const n = this.cell(x + dx, z + dz);
          return n && this.baseAlive[(z + dz) * W + x + dx] ? n : null;
        };
        // 四个方向是否暴露：邻居更矮（或不存在）
        const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;
        const exposed = dirs.map(([dx, dz]) => { const n = nb(dx, dz); return !n || n.top < top - BEVEL * 0.6; });
        const [eW, eE, eS, eN] = exposed;
        const X = [x, x + BEVEL, x + 1 - BEVEL, x + 1], Z = [z, z + BEVEL, z + 1 - BEVEL, z + 1];
        const Y = (i: number, j: number) => ((i === 0 && eW) || (i === 3 && eE) || (j === 0 && eS) || (j === 3 && eN)) ? top - BEVEL : top;
        const occ = (i: number, j: number) => {
          const sx = i <= 1 ? -1 : 1, sz = j <= 1 ? -1 : 1;
          let n = 0;
          for (const [dx, dz] of [[sx, 0], [0, sz], [sx, sz]]) {
            const o = this.cell(x + dx!, z + dz!);
            if (o && o.top > top + 0.2) n += Math.min(1, (o.top - top) / 0.6);
          }
          const edge = i === 0 || i === 3 || j === 0 || j === 3;
          return 1 - n * (edge ? 0.2 : 0.14);
        };
        for (let j = 0; j < 3; j++) {
          for (let i = 0; i < 3; i++) {
            const a = [X[i]!, Y(i, j), Z[j]!], b = [X[i + 1]!, Y(i + 1, j), Z[j]!];
            const c2 = [X[i + 1]!, Y(i + 1, j + 1), Z[j + 1]!], d = [X[i]!, Y(i, j + 1), Z[j + 1]!];
            const oa = occ(i, j), ob = occ(i + 1, j), oc = occ(i + 1, j + 1), od = occ(i, j + 1);
            tri(a, d, c2, la, pa, [oa, od, oc], k);
            tri(a, c2, b, la, pa, [oa, oc, ob], k);
          }
        }
        // 侧面：从邻居的顶面（或柱底）到倒角下沿
        const sideTop = top - BEVEL;
        const faces = [
          { e: eW, n: nb(-1, 0), a: [x, z], b: [x, z + 1] },
          { e: eE, n: nb(1, 0), a: [x + 1, z + 1], b: [x + 1, z] },
          { e: eS, n: nb(0, -1), a: [x + 1, z], b: [x, z] },
          { e: eN, n: nb(0, 1), a: [x, z + 1], b: [x + 1, z + 1] },
        ];
        for (const f of faces) {
          if (!f.e) continue;
          const low = f.n ? Math.max(bottom, f.n.top) : bottom;
          if (sideTop - low > 0.005) {
            const aoLow = f.n ? 0.5 : 0.7;
            const p0 = [f.a[0]!, low, f.a[1]!], p1 = [f.b[0]!, low, f.b[1]!], p2 = [f.b[0]!, sideTop, f.b[1]!], p3 = [f.a[0]!, sideTop, f.a[1]!];
            const kk = c.bed ? 1 : f.n ? 0 : 2;
            tri(p0, p1, p2, la, pa, [aoLow, aoLow, 1], kk);
            tri(p0, p2, p3, la, pa, [aoLow, 1, 1], kk);
          }
          // 邻居浮得更高（空岛底部）：露出的下半截
          if (f.n && f.n.bottom > bottom + 0.01) {
            const hi = Math.min(f.n.bottom, sideTop);
            const p0 = [f.a[0]!, bottom, f.a[1]!], p1 = [f.b[0]!, bottom, f.b[1]!], p2 = [f.b[0]!, hi, f.b[1]!], p3 = [f.a[0]!, hi, f.a[1]!];
            tri(p0, p1, p2, la, pa, [0.6, 0.6, 0.8], 2);
            tri(p0, p2, p3, la, pa, [0.6, 0.8, 0.8], 2);
          }
        }
      }
    }
    if (!pos.length) return;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute('aLayers', new BufferAttribute(new Float32Array(lay), 2));
    g.setAttribute('aPoint', new BufferAttribute(new Float32Array(pts), 2));
    g.setAttribute('aAo', new BufferAttribute(new Float32Array(ao), 1));
    g.setAttribute('aKind', new BufferAttribute(new Float32Array(kind), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new Mesh(g, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.meshes.set(key, mesh);
  }

  /** 同一关卡换局时恢复上局已被炸碎的地形。 */
  bind(view: SimView): void {
    for (const c of this.bases.values()) this.changed.add(c);
    this.sync(view);
  }

  removed(point: number): void {
    const c = this.bases.get(point);
    if (c) this.changed.add(c);
  }

  /** 地形柱基座被炸碎时重建所在与相邻的区块 */
  sync(view: SimView): void {
    if (!this.changed.size) return;
    const W = this.level.width;
    const dirty = new Set<number>();
    for (const c of this.changed) {
      const i = c.z * W + c.x;
      const alive = view.pointAlive[c.basePoint] === 1 ? 1 : 0;
      if (alive === this.baseAlive[i]) continue;
      this.baseAlive[i] = alive;
      for (const [dx, dz] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ccx = Math.floor((c.x + dx!) / CHUNK), ccz = Math.floor((c.z + dz!) / CHUNK);
        if (ccx >= 0 && ccz >= 0 && ccx < this.chunkX && ccz < this.chunkZ) dirty.add(ccz * this.chunkX + ccx);
      }
    }
    this.changed.clear();
    for (const k of dirty) this.build(k % this.chunkX, Math.floor(k / this.chunkX));
  }

  dispose(): void {
    for (const m of this.meshes.values()) { this.scene.remove(m); m.geometry.dispose(); }
    this.material.dispose();
    void this.theme;
  }
}
