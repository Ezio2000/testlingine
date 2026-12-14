// 分块柱形地形。每个格子可指定表面、侧面和支撑点，负编号表示未绑定。
import { Float32BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, type Scene } from 'three';
import { ChunkMeshes, NOISE } from '@ningine/renderer-three';
import { TRIPLANAR, SURFACE_STATE, type AtlasUniforms } from '../materials/state';

export interface TerrainCell {
  top: number; bottom: number;
  side: number; cap: number;
  capPoint: number; basePoint: number;
  bed?: boolean;
}

export interface TerrainUniforms extends AtlasUniforms {
  uGlow: { value: Color };
  uBed: { value: Color };
}

function terrainMaterial(u: TerrainUniforms): MeshStandardMaterial {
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
        ${SURFACE_STATE}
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

export class ColumnTerrain {
  private readonly chunks: ChunkMeshes;
  private readonly alive: Uint8Array;
  private readonly bases = new Map<number, number>();
  private readonly changed = new Set<number>();
  readonly material: MeshStandardMaterial;
  get meshes() { return this.chunks.meshes; }

  constructor(scene: Scene, private width: number, private depth: number,
    private cells: readonly (TerrainCell | null)[], uniforms: TerrainUniforms,
    private chunkSize = 8, private bevel = 0.07) {
    if (cells.length !== width * depth) throw new Error('地形尺寸与格子数量不匹配');
    cells.forEach((c, i) => { if (c && c.basePoint >= 0) this.bases.set(c.basePoint, i); });
    this.alive = new Uint8Array(cells.length).fill(1);
    this.material = terrainMaterial(uniforms);
    this.chunks = new ChunkMeshes(scene, width, depth, chunkSize, (x, z) => this.build(x, z));
    this.chunks.flush();
  }

  private cell(x: number, z: number) {
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return null;
    return this.cells[z * this.width + x];
  }

  private build(cx: number, cz: number): Mesh | undefined {
    const pos: number[] = [], nor: number[] = [], lay: number[] = [], pts: number[] = [], ao: number[] = [], kind: number[] = [];
    const { width: W, chunkSize: CHUNK, bevel: BEVEL } = this;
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
    for (let z = cz * CHUNK; z < Math.min(this.depth, (cz + 1) * CHUNK); z++) {
      for (let x = cx * CHUNK; x < Math.min(W, (cx + 1) * CHUNK); x++) {
        const c = this.cell(x, z);
        if (!c || !this.alive[z * W + x]) continue;
        const top = c.top, bottom = c.bottom;
        const la = [c.cap, c.side], pa = [c.capPoint, top];
        const k = c.bed ? 1 : 0;
        const nb = (dx: number, dz: number) => {
          const n = this.cell(x + dx, z + dz);
          return n && this.alive[(z + dz) * W + x + dx] ? n : null;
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
          const side = (lo: number, hi: number, shade: number, light: number, kind: number) => {
            const a = [f.a[0]!, lo, f.a[1]!], b = [f.b[0]!, lo, f.b[1]!];
            const d = [f.a[0]!, hi, f.a[1]!], e = [f.b[0]!, hi, f.b[1]!];
            tri(a, b, e, la, pa, [shade, shade, light], kind);
            tri(a, e, d, la, pa, [shade, light, light], kind);
          };
          const low = f.n ? Math.max(bottom, f.n.top) : bottom;
          if (sideTop - low > 0.005) side(low, sideTop, f.n ? 0.5 : 0.7, 1, c.bed ? 1 : f.n ? 0 : 2);
          // 邻居浮得更高时，补上露出的下半截。
          if (f.n && f.n.bottom > bottom + 0.01) side(bottom, Math.min(f.n.bottom, sideTop), 0.6, 0.8, 2);
        }
      }
    }
    if (!pos.length) return;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
    g.setAttribute('aLayers', new Float32BufferAttribute(lay, 2));
    g.setAttribute('aPoint', new Float32BufferAttribute(pts, 2));
    g.setAttribute('aAo', new Float32BufferAttribute(ao, 1));
    g.setAttribute('aKind', new Float32BufferAttribute(kind, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new Mesh(g, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  bind(view: { readonly pointAlive: ArrayLike<number> }): void {
    for (const point of this.bases.keys()) this.changed.add(point);
    this.sync(view);
  }

  removed(point: number): void {
    if (this.bases.has(point)) this.changed.add(point);
  }

  /** 支撑点移除或换局时，只重建自身和相邻的区块。 */
  sync(view: { readonly pointAlive: ArrayLike<number> }): void {
    if (!this.changed.size) return;
    for (const point of this.changed) {
      const i = this.bases.get(point)!;
      const alive = view.pointAlive[point] === 1 ? 1 : 0;
      if (alive === this.alive[i]) continue;
      this.alive[i] = alive;
      const x = i % this.width, z = Math.floor(i / this.width);
      for (const [dx, dz] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        this.chunks.invalidate(x + dx, z + dz);
      }
    }
    this.changed.clear();
    this.chunks.flush();
  }

  dispose(): void {
    this.chunks.dispose();
    this.material.dispose();
  }
}

export { FluidLayers, type FluidCell } from './fluids';
